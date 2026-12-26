import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";
import * as Ajv2020Module from "ajv/dist/2020.js";
import * as AddFormatsModule from "ajv-formats";
import { stringFlag, type ParsedArgs } from "../args.js";
import { CliError, ExitCode } from "../errors.js";
import { readContractSchema } from "../schema.js";

interface ValidationIssue {
  file: string;
  line?: number;
  message: string;
}

async function collectFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await collectFiles(full)));
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
  return out.sort();
}


export async function runFixturesValidate(args: ParsedArgs): Promise<number> {
  const dir = stringFlag(args.flags, "dir", true)!;
  const expectedVersion = stringFlag(args.flags, "schema-version");
  let files: string[];
  try {
    files = await collectFiles(dir);
  } catch (error) {
    throw new CliError(`Unable to read fixture directory: ${(error as Error).message}`, ExitCode.Filesystem);
  }

  type AjvInstance = {
    compile(schema: unknown): ((data: unknown) => boolean) & {
      errors?: Array<{ instancePath?: string; message?: string }> | null;
    };
  };
  type AjvConstructor = new (options: Record<string, unknown>) => AjvInstance;
  type AddFormats = (ajv: unknown) => void;
  const Ajv2020 = (Ajv2020Module as unknown as { default: AjvConstructor }).default;
  const addFormats = (AddFormatsModule as unknown as { default: AddFormats }).default;
  const ajv = new Ajv2020({ allErrors: true, strict: false });
  addFormats(ajv);

  const catalogSchema = JSON.parse(await readContractSchema("catalog-fixture.schema.json"));
  const httpSchema = JSON.parse(await readContractSchema("http-fixture.schema.json"));
  const validateCatalog = ajv.compile(catalogSchema);
  const validateHttp = ajv.compile(httpSchema);

  const issues: ValidationIssue[] = [];
  let checkedCatalog = 0;
  let checkedRequests = 0;

  for (const file of files) {
    const relative = path.relative(dir, file);
    const segments = relative.split(path.sep);
    const isJsonl = file.endsWith(".jsonl");
    const isCatalogFixture = segments.includes("catalog") && file.endsWith(".json");
    if (!isJsonl && !isCatalogFixture) continue;

    let text: string;
    try {
      text = await readFile(file, "utf8");
    } catch (error) {
      issues.push({ file: relative, message: `unreadable: ${(error as Error).message}` });
      continue;
    }

    if (isJsonl) {
      const lines = text.split(/\r?\n/);
      for (const [index, line] of lines.entries()) {
        if (line.trim().length === 0) continue;
        let value: unknown;
        try {
          value = JSON.parse(line);
        } catch {
          issues.push({ file: relative, line: index + 1, message: "invalid JSON" });
          continue;
        }
        checkedRequests += 1;
        if (expectedVersion && (value as { schemaVersion?: string }).schemaVersion !== expectedVersion) {
          issues.push({
            file: relative,
            line: index + 1,
            message: `schemaVersion does not match ${expectedVersion}`,
          });
          continue;
        }
        if (!validateHttp(value)) {
          for (const error of validateHttp.errors ?? []) {
            issues.push({
              file: relative,
              line: index + 1,
              message: `${error.instancePath || "/"} ${error.message ?? "invalid"}`,
            });
          }
          continue;
        }
        const response = (value as { response?: { bodyFile?: string; bodySha256?: string } }).response;
        if (response?.bodyFile) {
          const bodyTarget = path.resolve(path.dirname(file), response.bodyFile);
          const relativeToDir = path.relative(path.resolve(dir), bodyTarget);
          if (relativeToDir.startsWith("..") || path.isAbsolute(relativeToDir)) {
            issues.push({
              file: relative,
              line: index + 1,
              message: `bodyFile escapes fixture directory: ${response.bodyFile}`,
            });
            continue;
          }
          try {
            const bytes = await readFile(bodyTarget);
            if (response.bodySha256) {
              const digest = createHash("sha256").update(bytes).digest("hex");
              if (digest !== response.bodySha256) {
                issues.push({
                  file: relative,
                  line: index + 1,
                  message: `bodySha256 mismatch for ${response.bodyFile}`,
                });
              }
            }
          } catch {
            issues.push({
              file: relative,
              line: index + 1,
              message: `bodyFile not found: ${response.bodyFile}`,
            });
          }
        }
      }
    } else {
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        issues.push({ file: relative, message: "invalid JSON" });
        continue;
      }
      checkedCatalog += 1;
      if (expectedVersion && (value as { schemaVersion?: string }).schemaVersion !== expectedVersion) {
        issues.push({ file: relative, message: `schemaVersion does not match ${expectedVersion}` });
        continue;
      }
      if (!validateCatalog(value)) {
        for (const error of validateCatalog.errors ?? []) {
          issues.push({
            file: relative,
            message: `${error.instancePath || "/"} ${error.message ?? "invalid"}`,
          });
        }
      }
    }
  }

  if (issues.length > 0) {
    for (const issue of issues) {
      process.stderr.write(
        `${issue.file}${issue.line ? `:${issue.line}` : ""}: ${issue.message}\n`,
      );
    }
    throw new CliError(
      `Fixture validation failed with ${issues.length} issue(s)`,
      ExitCode.Schema,
    );
  }
  process.stdout.write(
    `fixtures ok: ${checkedCatalog} catalog file(s), ${checkedRequests} HTTP request(s)\n`,
  );
  return 0;
}
