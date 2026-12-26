import type { UploadedFile } from "@4d/core";
import { FourDError } from "@4d/core";
import type { OfflineStore, PendingAttachment } from "../types.js";

export interface EnqueueAttachmentInput {
  attachmentId?: string;
  mutationId: string;
  localUri: string;
  mimeType: string;
  fileName?: string;
  kind: "image" | "binary";
}

export type AttachmentUploader = (attachment: PendingAttachment) => Promise<UploadedFile>;

function defaultId(): string {
  const cryptoObj = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (cryptoObj?.randomUUID) return `att-${cryptoObj.randomUUID()}`;
  return `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Deferred attachment uploads. Attachments must finish uploading before the
 * dependent entity mutation is replayed unless the server contract supports
 * atomic attachment association.
 */
export class AttachmentQueue {
  private readonly store: OfflineStore;
  private readonly now: () => Date;
  private readonly idleListeners = new Set<() => void>();

  constructor(options: { store: OfflineStore; now?: () => Date }) {
    this.store = options.store;
    this.now = options.now ?? (() => new Date());
  }

  async enqueue(input: EnqueueAttachmentInput): Promise<PendingAttachment> {
    if (!input.localUri) throw new FourDError("validation", "Attachment requires a local URI");
    if (!input.mimeType || !input.mimeType.includes("/")) {
      throw new FourDError("validation", "Attachment requires a valid MIME type");
    }
    const attachment: PendingAttachment = {
      attachmentId: input.attachmentId ?? defaultId(),
      mutationId: input.mutationId,
      localUri: input.localUri,
      mimeType: input.mimeType,
      fileName: input.fileName,
      kind: input.kind,
      status: "pending",
      createdAt: this.now().toISOString(),
    };
    await this.store.transaction(async (tx) => {
      await tx.putAttachment(attachment);
    });
    return attachment;
  }

  async forMutation(mutationId: string): Promise<PendingAttachment[]> {
    return this.store.transaction(async (tx) => tx.getAttachmentsForMutation(mutationId));
  }

  /**
   * Uploads all pending attachments for a mutation in creation order.
   * Returns a map of attachmentId -> uploadedId.
   */
  async uploadForMutation(
    mutationId: string,
    uploader: AttachmentUploader,
  ): Promise<Record<string, string>> {
    const attachments = await this.forMutation(mutationId);
    const uploaded: Record<string, string> = {};
    for (const attachment of attachments) {
      if (attachment.status === "uploaded" && attachment.uploadedId) {
        uploaded[attachment.attachmentId] = attachment.uploadedId;
        continue;
      }
      await this.store.transaction(async (tx) => {
        await tx.updateAttachment(attachment.attachmentId, { status: "uploading" });
      });
      try {
        const result = await uploader(attachment);
        await this.store.transaction(async (tx) => {
          await tx.updateAttachment(attachment.attachmentId, {
            status: "uploaded",
            uploadedId: result.id,
          });
        });
        uploaded[attachment.attachmentId] = result.id;
      } catch (error) {
        await this.store.transaction(async (tx) => {
          await tx.updateAttachment(attachment.attachmentId, { status: "failed" });
        });
        throw error;
      }
    }
    return uploaded;
  }

  /** Hook suitable for OutboxOptions.beforeMutation. */
  beforeMutation(uploader: AttachmentUploader): (mutation: { mutationId: string }) => Promise<void> {
    return async (mutation) => {
      await this.uploadForMutation(mutation.mutationId, uploader);
    };
  }

  async markUploaded(attachmentId: string, uploadedId: string): Promise<void> {
    await this.store.transaction(async (tx) => {
      await tx.updateAttachment(attachmentId, { status: "uploaded", uploadedId });
    });
    for (const listener of [...this.idleListeners]) listener();
  }
}
