import { FourDError, redactSecrets, type FourDErrorKind } from "@4d/core";

export const ExitCode = {
  Success: 0,
  General: 1,
  InvalidArguments: 2,
  Network: 3,
  Authentication: 4,
  Protocol: 5,
  Schema: 6,
  Filesystem: 7,
  Compatibility: 8,
} as const;

export class CliError extends Error {
  readonly exitCode: number;
  readonly kind?: FourDErrorKind;
  constructor(message: string, exitCode: number = ExitCode.General) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
  }
}

export function exitCodeForError(error: unknown): number {
  if (error instanceof CliError) return error.exitCode;
  if (error instanceof FourDError) {
    switch (error.kind) {
      case "network":
      case "timeout":
      case "tls":
        return ExitCode.Network;
      case "authentication":
      case "authorization":
      case "session-expired":
      case "license-limit":
        return ExitCode.Authentication;
      case "protocol":
      case "serialization":
      case "unsupported":
      case "http":
        return ExitCode.Protocol;
      case "validation":
        return ExitCode.InvalidArguments;
      default:
        return ExitCode.General;
    }
  }
  if (isNodeFilesystemError(error)) return ExitCode.Filesystem;
  return ExitCode.General;
}

function isNodeFilesystemError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: string }).code;
  return typeof code === "string" && /^E[A-Z]+$/.test(code);
}

export function safeErrorMessage(error: unknown): string {
  if (error instanceof FourDError) {
    const serialized = redactSecrets(error.toJSON()) as Record<string, unknown>;
    return JSON.stringify(serialized);
  }
  if (error instanceof Error) return error.message;
  return String(error);
}
