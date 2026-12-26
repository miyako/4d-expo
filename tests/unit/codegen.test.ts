import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { generateSources, normalizeCatalog, writeGenerated } from "@4d/codegen";

const fixturePath = fileURLToPath(
  new URL("../../fixtures/catalog/sample-retail-catalog.json", import.meta.url),
);
const tempDirs: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "4d-codegen-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function sampleCatalog(): Promise<unknown> {
  return JSON.parse(await readFile(fixturePath, "utf8"));
}

describe("catalog normalization", () => {
  it("preserves raw catalog and normalizes dataclasses/attributes", async () => {
    const raw = await sampleCatalog();
    const normalized = normalizeCatalog(raw);
    expect(normalized.raw).toBe(raw);
    expect(normalized.dataclasses.map((dc) => dc.name)).toEqual([
      "Attachments",
      "Departments",
      "Employees",
    ]);
    const employees = normalized.dataclasses.find((dc) => dc.name === "Employees")!;
    expect(employees.primaryKey).toBe("ID");
    expect(employees.attributes.find((a) => a.name === "fullName")?.calculated).toBe(true);
    expect(employees.attributes.find((a) => a.name === "department")?.relation).toBe("entity");
    expect(employees.attributes.find((a) => a.name === "department")?.relatedDataClass).toBe(
      "Departments",
    );
    expect(normalized.warnings).toEqual([]);
  });

  it("accepts attributes as an object map and flags unknown types", () => {
    const normalized = normalizeCatalog({
      dataclasses: {
        Things: {
          primaryKey: "ID",
          attributes: {
            ID: { type: "integer", primaryKey: true },
            mystery: { type: "quantum" },
          },
        },
      },
    });
    expect(normalized.dataclasses[0].attributes.map((a) => a.name)).toEqual(["ID", "mystery"]);
    expect(normalized.dataclasses[0].attributes[1].unknownType).toBe(true);
    expect(normalized.warnings[0]).toContain("mystery");
  });
});

describe("TypeScript generation", () => {
  it("maps 4D scalar, reference, media, collection and unknown types", async () => {
    const raw = (await sampleCatalog()) as { catalog: { dataclasses: any[] } };
    raw.catalog.dataclasses.find((dc) => dc.name === "Employees").attributes.push({
      name: "mystery",
      type: "quantum",
    });
    const result = generateSources(raw, { outDir: "unused" });
    const types = result.files.find((file) => file.path === "types.ts")!.content;
    const employees = types.slice(types.indexOf("export interface Employees"), types.indexOf("export interface Employees") + 2500);
    expect(employees).toContain("readonly ID?: string;");
    expect(employees).toContain("nationalId?: string;");
    expect(employees).toContain("hiredAt?: string;");
    expect(employees).toContain("photo?: DeferredReference;");
    expect(employees).toContain("department?: DeferredReference;");
    expect(employees).toContain("metadata?: unknown;");
    expect(employees).toContain("tags?: unknown[];");
    expect(employees).toContain("readonly fullName?: string;");
    expect(employees).toContain("readonly auditStamp?: number;");
    expect(employees).toContain("mystery?: unknown;");
    expect(employees).toContain('"bulkCreate"(...args: unknown[]): Promise<unknown>;');
    expect(result.warnings.some((warning) => warning.includes("quantum"))).toBe(true);
  });

  it("supports bigint, Date, any and expanded relation options", async () => {
    const result = generateSources(await sampleCatalog(), {
      outDir: "unused",
      long64: "bigint",
      date: "date",
      unknown: "any",
      relations: "expanded-union",
      style: "type",
      strict: true,
    });
    const types = result.files.find((file) => file.path === "types.ts")!.content;
    expect(types).toContain("export type Employees = {");
    expect(types).toContain("nationalId: bigint;");
    expect(types).toContain("hiredAt: Date;");
    expect(types).toContain("department: DeferredReference | Departments;");
  });

  it("is byte-deterministic across catalog ordering", async () => {
    const first = generateSources(await sampleCatalog(), { outDir: "unused" });
    const raw = (await sampleCatalog()) as { catalog: { dataclasses: unknown[] } };
    raw.catalog.dataclasses.reverse();
    const second = generateSources(raw, { outDir: "unused" });
    for (const file of first.files) {
      expect(second.files.find((f) => f.path === file.path)!.content).toBe(file.content);
    }
  });

  it("cleans only files recorded in the previous manifest", async () => {
    const dir = await tempDir();
    await writeFile(path.join(dir, "old.ts"), "old", "utf8");
    await writeFile(path.join(dir, "keep.ts"), "keep", "utf8");
    await writeFile(
      path.join(dir, ".4d-codegen-manifest.json"),
      JSON.stringify({
        schemaVersion: "1.0.0",
        generator: "@4d/codegen@0.1.0",
        files: ["old.ts", "../escape.ts"],
      }),
      "utf8",
    );
    const result = await writeGenerated(await sampleCatalog(), { outDir: dir, clean: true });
    const files = await readdir(dir);
    expect(files).not.toContain("old.ts");
    expect(files).toContain("keep.ts");
    expect(files).toContain("types.ts");
    expect(files).toContain("repositories.ts");
    expect(files).toContain("index.ts");
    expect(result.files.map((f) => f.path)).toEqual(["types.ts", "repositories.ts", "index.ts"]);
    const manifest = JSON.parse(
      await readFile(path.join(dir, ".4d-codegen-manifest.json"), "utf8"),
    ) as { files: string[] };
    expect(manifest.files).toEqual(["index.ts", "repositories.ts", "types.ts"]);
  });

  it("repositories reference the typed data classes", async () => {
    const result = generateSources(await sampleCatalog(), { outDir: "unused" });
    const repositories = result.files.find((file) => file.path === "repositories.ts")!.content;
    expect(repositories).toContain('client.dataClass<Employees>("Employees")');
    expect(repositories).toContain("readonly Employees: DataClass<Employees>;");
    expect(repositories).toContain('from "./types.js"');
  });
});
