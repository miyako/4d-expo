import type { FourDError } from "@4d/core";
import { boolFlag, stringFlag, type ParsedArgs } from "../args.js";
import { createCliClient } from "../client.js";
import { CliError, ExitCode, safeErrorMessage, exitCodeForError } from "../errors.js";

export interface DoctorReport {
  url: string;
  restPath: string;
  authMode: string;
  reachable: boolean;
  sessionStatus?: string;
  catalog?: {
    accessible: boolean;
    dataclassCount?: number;
    singletonCount?: number;
    serverVersion?: string | null;
    features?: Record<string, boolean>;
  };
  cookieCapabilities?: {
    persistent: boolean;
    readable: boolean;
    supportsMultipleDomains: boolean;
  };
  error?: Record<string, unknown>;
}

export async function runDoctor(args: ParsedArgs): Promise<number> {
  const url = stringFlag(args.flags, "url", true)!;
  const restPath = stringFlag(args.flags, "rest-path");
  const authModeFlag = stringFlag(args.flags, "auth-mode") ?? "guest";
  if (!["force-login", "directory", "guest"].includes(authModeFlag)) {
    throw new CliError("--auth-mode must be force-login, directory or guest", ExitCode.InvalidArguments);
  }
  const jsonOutput = boolFlag(args.flags, "json");
  const timeoutMs = stringFlag(args.flags, "timeout-ms");
  const authMode =
    authModeFlag === "directory"
      ? ({ kind: "directory" } as const)
      : authModeFlag === "force-login"
        ? ({ kind: "force-login" } as const)
        : ({ kind: "guest" } as const);

  const client = await createCliClient({
    url,
    restPath,
    authMode,
    timeoutMs: timeoutMs ? Number(timeoutMs) : undefined,
    quiet: true,
    verbose: boolFlag(args.flags, "verbose"),
  });

  const report: DoctorReport = {
    url: client.uri.baseUrl,
    restPath: client.uri.restPath || "/",
    authMode: authModeFlag,
    reachable: true,
    sessionStatus: client.session.state().status,
  };
  const cookieStore = {
    // Doctor only reports adapter capability; CLI uses an in-memory store.
    async getCapabilities() {
      return { persistent: false, readable: true, supportsMultipleDomains: false };
    },
  };
  report.cookieCapabilities = await cookieStore.getCapabilities();

  let exitCode = 0;
  try {
    const catalog = await client.catalog.get();
    const methods = catalog.dataclasses.flatMap((dc) =>
      Array.isArray(dc.methods) ? dc.methods : dc.methods ? Object.keys(dc.methods) : [],
    );
    report.catalog = {
      accessible: true,
      dataclassCount: catalog.dataclasses.length,
      singletonCount: 0,
      serverVersion: catalog.version ?? null,
      features: {
        dataclasses: catalog.dataclasses.length > 0,
        classFunctions: methods.length > 0,
        singletons: false,
      },
    };
    try {
      const all = await client.catalog.getAll();
      report.catalog.singletonCount = all.singletons?.length ?? 0;
      report.catalog.features = {
        dataclasses: all.dataclasses.length > 0,
        classFunctions: methods.length > 0,
        singletons: (all.singletons?.length ?? 0) > 0,
      };
    } catch {
      // $catalog/$all may be unavailable on some servers; the base catalog is enough.
    }
  } catch (error) {
    report.catalog = { accessible: false };
    const fourD = error as FourDError;
    report.error = {
      kind: fourD?.kind ?? "unknown",
      message: fourD?.message ?? String(error),
      status: fourD?.details?.status,
    };
    if (fourD?.kind === "network" || fourD?.kind === "timeout" || fourD?.kind === "tls") {
      report.reachable = false;
      exitCode = exitCodeForError(error);
    } else if (fourD?.kind === "authentication" || fourD?.kind === "session-expired") {
      report.sessionStatus = "needs-authentication";
      // Reachability is proven; report the auth requirement as a doctor result.
      exitCode = 0;
    }
  }

  if (jsonOutput) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`4D server: ${report.url}${report.restPath}\n`);
    process.stdout.write(`reachable: ${report.reachable ? "yes" : "no"}\n`);
    process.stdout.write(`auth mode: ${report.authMode}\n`);
    process.stdout.write(`session: ${report.sessionStatus}\n`);
    if (report.catalog?.accessible) {
      process.stdout.write(
        `catalog: ok (${report.catalog.dataclassCount ?? 0} dataclasses, ${
          report.catalog.singletonCount ?? 0
        } singletons)\n`,
      );
      process.stdout.write(`server version: ${report.catalog.serverVersion ?? "unknown"}\n`);
    } else if (report.error) {
      process.stdout.write(`catalog: unavailable (${String(report.error.kind)})\n`);
    }
    if (report.cookieCapabilities) {
      process.stdout.write(
        `cookie adapter: persistent=${report.cookieCapabilities.persistent} readable=${report.cookieCapabilities.readable} multiDomain=${report.cookieCapabilities.supportsMultipleDomains}\n`,
      );
    }
  }
  if (exitCode !== 0 && report.error) {
    process.stderr.write(`${safeErrorMessage(report.error)}\n`);
  }
  return exitCode;
}
