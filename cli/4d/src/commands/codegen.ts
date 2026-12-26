import { readFile } from "node:fs/promises";
import { boolFlag, stringFlag, type ParsedArgs } from "../args.js";
import { CliError, ExitCode } from "../errors.js";

export async function runCodegen(args: ParsedArgs): Promise<number> {
  const catalogPath = stringFlag(args.flags, "catalog", true)!;
  const outDir = stringFlag(args.flags, "out-dir", true)!;
  const style = stringFlag(args.flags, "style") ?? "interface";
  const long64 = stringFlag(args.flags, "long64") ?? "string";
  const date = stringFlag(args.flags, "date") ?? "string";
  const unknown = stringFlag(args.flags, "unknown") ?? "unknown";
  const relations = stringFlag(args.flags, "relations") ?? "deferred";

  if (!["interface", "type"].includes(style)) {
    throw new CliError("--style must be interface or type", ExitCode.InvalidArguments);
  }
  if (!["string", "bigint"].includes(long64)) {
    throw new CliError("--long64 must be string or bigint", ExitCode.InvalidArguments);
  }
  if (!["string", "date"].includes(date)) {
    throw new CliError("--date must be string or date", ExitCode.InvalidArguments);
  }
  if (!["unknown", "any"].includes(unknown)) {
    throw new CliError("--unknown must be unknown or any", ExitCode.InvalidArguments);
  }
  if (!["deferred", "expanded-union"].includes(relations)) {
    throw new CliError("--relations must be deferred or expanded-union", ExitCode.InvalidArguments);
  }

  let rawText: string;
  try {
    rawText = await readFile(catalogPath, "utf8");
  } catch (error) {
    throw new CliError(`Unable to read catalog: ${(error as Error).message}`, ExitCode.Filesystem);
  }
  let catalog: unknown;
  try {
    catalog = JSON.parse(rawText);
  } catch {
    throw new CliError("Catalog file is not valid JSON", ExitCode.InvalidArguments);
  }

  // Dynamically import after argument validation to keep startup light.
  const { writeGenerated } = await import("@4d/codegen");
  const result = await writeGenerated(catalog, {
    outDir,
    name: stringFlag(args.flags, "name"),
    style: style as "interface" | "type",
    long64: long64 as "string" | "bigint",
    date: date as "string" | "date",
    unknown: unknown as "unknown" | "any",
    relations: relations as "deferred" | "expanded-union",
    strict: boolFlag(args.flags, "strict"),
    clean: boolFlag(args.flags, "clean"),
  });

  for (const warning of result.warnings) {
    process.stderr.write(`warning: ${warning}\n`);
  }
  if (!boolFlag(args.flags, "quiet")) {
    process.stdout.write(`generated ${result.files.length} files in ${outDir}\n`);
    for (const file of result.files) process.stdout.write(`  ${file.path}\n`);
  }
  return 0;
}
