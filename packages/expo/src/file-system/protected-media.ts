import type { DeferredReference, MediaClient } from "@4d/core";
import { FourDError } from "@4d/core";

export interface MediaCacheFileBackend {
  exists(uri: string): Promise<boolean>;
  write(uri: string, bytes: Uint8Array): Promise<void>;
  delete(uri: string): Promise<void>;
}

export interface ProtectedMediaKey {
  serverId: string;
  dataClass: string;
  entityKey: string;
  attribute: string;
  version?: number | string;
}

export interface ProtectedMediaCacheOptions {
  media: MediaClient;
  directory: string;
  backend?: MediaCacheFileBackend;
}

function sanitize(value: string): string {
  return value.replace(/[^A-Za-z0-9._-]/g, "_");
}

/** Authenticated media cache: download through SDK transport, store a local file. */
export class ProtectedMediaCache {
  private readonly media: MediaClient;
  private readonly directory: string;
  private readonly backend: MediaCacheFileBackend;
  private readonly written = new Set<string>();

  constructor(options: ProtectedMediaCacheOptions) {
    this.media = options.media;
    this.directory = options.directory.replace(/\/$/, "");
    this.backend = options.backend ?? defaultBackend();
  }

  keyFor(key: ProtectedMediaKey): string {
    const version = key.version === undefined ? "none" : String(key.version);
    return [
      sanitize(key.serverId),
      sanitize(key.dataClass),
      sanitize(key.entityKey),
      sanitize(key.attribute),
      sanitize(version),
    ].join("__");
  }

  async getLocalUri(
    key: ProtectedMediaKey,
    deferred: DeferredReference,
    options: { format?: string } = {},
  ): Promise<string> {
    const fileName = `${this.keyFor(key)}.img`;
    const localUri = `${this.directory}/${fileName}`;
    if (await this.backend.exists(localUri)) {
      this.written.add(localUri);
      return localUri;
    }
    const remoteUri = this.media.imageUri(deferred, {
      format: options.format,
      version: typeof key.version === "number" ? key.version : undefined,
    });
    const bytes = await this.media.download(remoteUri);
    await this.backend.write(localUri, bytes);
    this.written.add(localUri);
    return localUri;
  }

  /**
   * Remove every cached file created by this instance. Call on logout and on
   * account/tenant switch.
   */
  async clear(): Promise<void> {
    for (const uri of [...this.written]) {
      try {
        await this.backend.delete(uri);
      } catch {
        // best effort
      }
      this.written.delete(uri);
    }
  }
}

function defaultBackend(): MediaCacheFileBackend {
  return {
    async exists(uri) {
      try {
        const FileSystem = await import("expo-file-system");
        if (typeof FileSystem.File === "function") {
          const file = new FileSystem.File(uri);
          return file.exists;
        }
      } catch {
        // ignore
      }
      return false;
    },
    async write(uri, bytes) {
      try {
        const FileSystem = await import("expo-file-system");
        const directory = uri.slice(0, uri.lastIndexOf("/"));
        const fileName = uri.slice(uri.lastIndexOf("/") + 1);
        if (typeof FileSystem.File === "function") {
          const file = new FileSystem.File(directory, fileName);
          await (file as unknown as { write(bytes: Uint8Array): Promise<void> }).write(bytes);
          return;
        }
      } catch {
        // ignore
      }
      throw new FourDError("unsupported", "No writable Expo file system backend is available", {
        details: { operation: "media.cache.write" },
      });
    },
    async delete(uri) {
      try {
        const FileSystem = await import("expo-file-system");
        if (typeof FileSystem.deleteAsync === "function") {
          await FileSystem.deleteAsync(uri, { idempotent: true });
        }
      } catch {
        // ignore
      }
    },
  };
}
