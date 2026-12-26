import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { boolFlag, stringFlag, type ParsedArgs } from "../args.js";
import { createCliClient, loadAuthConfig, loginWithConfig } from "../client.js";
import { CliError, ExitCode } from "../errors.js";

export async function runCatalogPull(args: ParsedArgs): Promise<number> {
  const url = stringFlag(args.flags, "url", true)!;
  const out = stringFlag(args.flags, "out");
  const restPath = stringFlag(args.flags, "rest-path");
  const format = stringFlag(args.flags, "format") ?? "json";
  if (format !== "json") {
    throw new CliError("catalog pull only supports --format json", ExitCode.InvalidArguments);
  }
  const all = boolFlag(args.flags, "all");
  const timeoutMs = stringFlag(args.flags, "timeout-ms");
  const authConfigPath = stringFlag(args.flags, "auth-config");
  const authConfig = authConfigPath ? await loadAuthConfig(authConfigPath) : undefined;

  const client = await createCliClient({
    url,
    restPath,
    authConfig,
    timeoutMs: timeoutMs ? Number(timeoutMs) : undefined,
    quiet: boolFlag(args.flags, "quiet"),
    verbose: boolFlag(args.flags, "verbose"),
  });
  await loginWithConfig(client, authConfig ?? { mode: "guest" });
  const raw = all ? (await client.catalog.getAll()).raw : (await client.catalog.get()).raw;
  const json = `${JSON.stringify(raw, null, 2)}\n`;
  if (!out) {
    process.stdout.write(json);
  } else {
    const target = path.resolve(out);
    try {
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, json, "utf8");
    } catch (error) {
      throw new CliError(`Unable to write catalog: ${(error as Error).message}`, ExitCode.Filesystem);
    }
    if (!boolFlag(args.flags, "quiet")) {
      process.stderr.write(`wrote ${target}\n`);
    }
  }
  return 0;
}
