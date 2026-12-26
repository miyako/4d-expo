import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { stringFlag, type ParsedArgs } from "../args.js";
import { CliError, ExitCode } from "../errors.js";

interface LedgerFeature {
  id: string;
  area?: string;
  status: "verified" | "provisional" | "divergent" | "unsupported";
  testedVersions?: string[];
  platforms?: string[];
  evidence?: unknown;
  fixture?: string;
  reference?: string;
  notes?: string;
  [key: string]: unknown;
}

interface Ledger {
  schemaVersion: string;
  features: LedgerFeature[];
  [key: string]: unknown;
}

const STATUSES = new Set(["verified", "provisional", "divergent", "unsupported"]);

function validateLedger(ledger: unknown): asserts ledger is Ledger {
  if (!ledger || typeof ledger !== "object" || Array.isArray(ledger)) {
    throw new CliError("Compatibility ledger must be a JSON object", ExitCode.Schema);
  }
  const obj = ledger as Record<string, unknown>;
  if (typeof obj.schemaVersion !== "string") {
    throw new CliError("Compatibility ledger requires schemaVersion", ExitCode.Schema);
  }
  if (!Array.isArray(obj.features)) {
    throw new CliError("Compatibility ledger requires a features array", ExitCode.Schema);
  }
  for (const [index, feature] of obj.features.entries()) {
    if (!feature || typeof feature !== "object") {
      throw new CliError(`features[${index}] must be an object`, ExitCode.Schema);
    }
    const f = feature as Record<string, unknown>;
    if (typeof f.id !== "string") {
      throw new CliError(`features[${index}] requires id`, ExitCode.Schema);
    }
    if (typeof f.status !== "string" || !STATUSES.has(f.status)) {
      throw new CliError(
        `features[${index}] (${f.id}) has invalid status ${String(f.status)}`,
        ExitCode.Schema,
      );
    }
  }
}

export function renderCompatMarkdown(ledger: Ledger): string {
  const lines: string[] = [
    "# 4D SDK Compatibility Ledger",
    "",
    `Schema: ${ledger.schemaVersion}`,
    "",
    "| Feature | Area | Status | Tested versions | Platforms | Evidence | Notes |",
    "| --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const feature of ledger.features) {
    const versions = feature.testedVersions?.length ? feature.testedVersions.join(", ") : "—";
    const platforms = feature.platforms?.length ? feature.platforms.join(", ") : "—";
    const evidence = feature.fixture
      ? `\`${feature.fixture}\``
      : feature.reference ??
        (Array.isArray(feature.evidence)
          ? feature.evidence.length > 0
            ? `${feature.evidence.length} evidence record(s)`
            : "—"
          : feature.evidence
            ? "present"
            : "—");
    const notes = (feature.notes ?? "").replace(/\|/g, "\\|").replace(/\n/g, " ");
    lines.push(
      `| ${feature.id} | ${feature.area ?? "—"} | ${feature.status} | ${versions} | ${platforms} | ${evidence} | ${notes} |`,
    );
  }
  lines.push("");
  const counts = new Map<string, number>();
  for (const feature of ledger.features) {
    counts.set(feature.status, (counts.get(feature.status) ?? 0) + 1);
  }
  lines.push("## Summary");
  lines.push("");
  for (const status of STATUSES) {
    lines.push(`- ${status}: ${counts.get(status) ?? 0}`);
  }
  lines.push("");
  return lines.join("\n");
}

export async function runCompatReport(args: ParsedArgs): Promise<number> {
  const ledgerPath = stringFlag(args.flags, "ledger", true)!;
  const format = stringFlag(args.flags, "format") ?? "markdown";
  if (!["markdown", "json"].includes(format)) {
    throw new CliError("--format must be markdown or json", ExitCode.InvalidArguments);
  }
  let text: string;
  try {
    text = await readFile(ledgerPath, "utf8");
  } catch (error) {
    throw new CliError(`Unable to read ledger: ${(error as Error).message}`, ExitCode.Filesystem);
  }
  let ledger: unknown;
  try {
    ledger = JSON.parse(text);
  } catch {
    throw new CliError("Compatibility ledger is not valid JSON", ExitCode.Schema);
  }
  validateLedger(ledger);
  const output =
    format === "json" ? `${JSON.stringify(ledger, null, 2)}\n` : renderCompatMarkdown(ledger);
  const out = stringFlag(args.flags, "out");
  if (out) {
    const target = path.resolve(out);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, output, "utf8");
    process.stdout.write(`wrote ${target}\n`);
  } else {
    process.stdout.write(output);
  }
  return 0;
}
