import { FourDError } from "../errors/four-d-error.js";
import type { CoreRequester } from "../client/requester.js";
import type {
  DeferredReference,
  FileSource,
  MediaClient,
  UploadOptions,
  UploadedFile,
} from "../types.js";

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

async function toBytes(source: FileSource): Promise<Uint8Array> {
  if (source instanceof Uint8Array) return source;
  if (source instanceof ArrayBuffer) return new Uint8Array(source);
  if (typeof Blob !== "undefined" && source instanceof Blob) {
    return new Uint8Array(await source.arrayBuffer());
  }
  if (isObject(source) && "bytes" in source && source.bytes) {
    const bytes = source.bytes;
    if (bytes instanceof Uint8Array) return bytes;
    if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  }
  throw new FourDError(
    "unsupported",
    "FileSource must carry bytes; use the Expo file adapter to read URIs before upload",
    { details: { operation: "media.upload" } },
  );
}

export class DefaultMediaClient implements MediaClient {
  private readonly requester: CoreRequester;

  constructor(requester: CoreRequester) {
    this.requester = requester;
  }

  async upload(source: FileSource, options: UploadOptions): Promise<UploadedFile> {
    if (options.kind !== "image" && options.kind !== "binary") {
      throw new FourDError("validation", "Upload kind must be image or binary");
    }
    if (!options.mimeType || !options.mimeType.includes("/")) {
      throw new FourDError("validation", "Upload requires a valid mimeType");
    }
    const bytes = await toBytes(source);
    const query = options.kind === "image" ? { $rawPict: true } : { $binary: true };
    const url = this.requester.uri.withQuery(this.requester.uri.upload(), query);
    const response = await this.requester.request<unknown>("POST", url, {
      rawBody: bytes,
      contentType: options.mimeType,
      timeoutMs: options.timeoutMs,
      signal: options.signal,
      operation: "media.upload",
    });
    const raw = response.data;
    let id: string | undefined;
    if (typeof raw === "string") id = raw;
    else if (isObject(raw)) {
      const value = raw.ID ?? raw.id ?? (isObject(raw.result) ? raw.result.ID ?? raw.result.id : undefined);
      if (typeof value === "string" || typeof value === "number") id = String(value);
    }
    if (!id) {
      throw new FourDError("protocol", "Upload response did not contain an upload ID", {
        details: { raw, operation: "media.upload" },
      });
    }
    return { id, reference: { ID: id }, raw };
  }

  imageUri(deferred: DeferredReference, options: { format?: string; version?: number } = {}): string {
    const uri = deferred?.__deferred?.uri;
    if (!uri || typeof uri !== "string") {
      throw new FourDError("validation", "Deferred reference does not contain a URI");
    }
    const resolved = this.requester.uri.resolve(uri);
    const params: Record<string, string | number | undefined> = {};
    if (options.format !== undefined) params.$imageformat = options.format;
    if (options.version !== undefined) params.$version = options.version;
    return this.requester.uri.withQuery(resolved, params);
  }

  async download(uri: string, options: { signal?: AbortSignal } = {}): Promise<Uint8Array> {
    const resolved = this.requester.uri.resolve(uri);
    const response = await this.requester.request<Uint8Array>("GET", resolved, {
      responseType: "bytes",
      // 4D's web server answers an explicit application/json Accept header
      // for a picture/blob endpoint with an HTML page (HTTP 200). A wildcard
      // Accept is required to receive the binary content itself.
      headers: { accept: "*/*" },
      signal: options.signal,
      operation: "media.download",
    });
    if (response.data instanceof Uint8Array) return response.data;
    if ((response.data as unknown) instanceof ArrayBuffer) {
      return new Uint8Array(response.data as unknown as ArrayBuffer);
    }
    return new TextEncoder().encode(String(response.data));
  }
}
