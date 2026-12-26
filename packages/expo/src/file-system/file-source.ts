import type { FileSource } from "@4d/core";
import { FourDError } from "@4d/core";

export interface ExpoFileSource {
  uri: string;
  bytes?: Uint8Array;
  mimeType?: string;
  name?: string;
}

/**
 * Reads a local file URI into bytes. Handles file:// URIs and platform URIs by
 * reading through expo-file-system's File API rather than assuming a POSIX path.
 */
export async function readExpoFile(uri: string): Promise<Uint8Array> {
  try {
    const FileSystem = await import("expo-file-system");
    if (typeof FileSystem.File === "function") {
      const file = new FileSystem.File(uri);
      return await file.bytes();
    }
    // Legacy API fallback: fetch handles content:// and file:// URIs on RN.
  } catch {
    // fall through to fetch
  }
  try {
    const response = await fetch(uri);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  } catch (error) {
    throw new FourDError("unsupported", `Unable to read local file URI: ${uri}`, {
      cause: error,
      details: { operation: "file.read" },
    });
  }
}

export async function fileSourceFromUri(uri: string, mimeType?: string): Promise<ExpoFileSource> {
  const bytes = await readExpoFile(uri);
  return { uri, bytes, mimeType };
}

export async function deleteExpoCacheFile(uri: string): Promise<void> {
  try {
    const FileSystem = await import("expo-file-system");
    if (typeof FileSystem.deleteAsync === "function") {
      await FileSystem.deleteAsync(uri, { idempotent: true });
    }
  } catch {
    // best effort
  }
}

export function cacheFileUri(directory: string | null, fileName: string): string {
  if (!directory) {
    throw new FourDError("unsupported", "No cache directory is available");
  }
  const safeName = fileName.replace(/[^A-Za-z0-9._-]/g, "_");
  return `${directory.replace(/\/$/, "")}/${safeName}`;
}
