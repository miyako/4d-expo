import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { startFakeFourDServer } from "../helpers/fake-fourd-server.js";

const execFileAsync = promisify(execFile);
const root = fileURLToPath(new URL("../../", import.meta.url));
const cli = path.join(root, "cli/4d/dist/index.js");
const tempDirs: string[] = [];

async function runCli(
  args: string[],
  options: { env?: NodeJS.ProcessEnv } = {},
): Promise<{ code: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [cli, ...args], {
      cwd: root,
      env: { ...process.env, ...options.env },
      maxBuffer: 8 * 1024 * 1024,
    });
    return { code: 0, stdout: String(stdout), stderr: String(stderr) };
  } catch (error) {
    const failure = error as { code?: number; stdout?: string; stderr?: string };
    return {
      code: typeof failure.code === "number" ? failure.code : 1,
      stdout: String(failure.stdout ?? ""),
      stderr: String(failure.stderr ?? ""),
    };
  }
}

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "4d-cli-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe("4d CLI", () => {
  it("validates fixtures, writes generated code and renders the compatibility report", async () => {
    const fixtures = await runCli(["fixtures", "validate", "--dir", "fixtures"]);
    expect(fixtures.code).toBe(0);
    expect(fixtures.stdout).toContain("fixtures ok");

    const outDir = await tempDir();
    const codegen = await runCli([
      "codegen",
      "--catalog",
      "fixtures/catalog/sample-retail-catalog.json",
      "--out-dir",
      outDir,
      "--clean",
      "--quiet",
    ]);
    expect(codegen.code).toBe(0);
    expect(await readdirNames(outDir)).toEqual(
      expect.arrayContaining([".4d-codegen-manifest.json", "index.ts", "repositories.ts", "types.ts"]),
    );

    const markdown = await runCli([
      "compat",
      "report",
      "--ledger",
      "docs/compatibility-ledger.json",
      "--format",
      "json",
    ]);
    expect(markdown.code).toBe(0);
    const ledger = JSON.parse(markdown.stdout) as { features: Array<{ status: string }> };
    expect(ledger.features.some((f) => f.status === "provisional")).toBe(true);
    for (const feature of ledger.features) {
      if (feature.status === "verified") expect(feature).toBeTruthy();
    }
  });

  it("reports fixture schema and body hash failures with exit code 6", async () => {
    const dir = await tempDir();
    await mkdir(path.join(dir, "responses"), { recursive: true });
    await writeFile(path.join(dir, "responses", "image.bin"), "bytes", "utf8");
    await writeFile(
      path.join(dir, "responses", "http-fixtures.jsonl"),
      `${JSON.stringify({
        schemaVersion: "1.0.0",
        id: "bad",
        request: {
          method: "GET",
          path: "/rest/x",
          query: {},
          headers: { accept: "application/json" },
          body: null,
        },
        response: {
          status: 200,
          headers: { "content-type": "application/json" },
          bodyFile: "image.bin",
          bodySha256: "0".repeat(64),
        },
        assertions: {
          redactHeaders: ["cookie"],
          matchQueryOrder: false,
          decoding: "json",
        },
        compatibility: {
          min4DVersion: null,
          max4DVersion: null,
          status: "provisional",
        },
      })}\n`,
      "utf8",
    );
    const result = await runCli(["fixtures", "validate", "--dir", dir]);
    expect(result.code).toBe(6);
    expect(result.stderr).toContain("bodySha256 mismatch");
  });

  it("rejects literal secrets in auth configs and never prints them", async () => {
    const dir = await tempDir();
    const config = path.join(dir, "auth.json");
    await writeFile(
      config,
      JSON.stringify({ mode: "force-login", password: "super-secret-value" }),
      { mode: 0o600 },
    );
    const result = await runCli([
      "catalog",
      "pull",
      "--url",
      "http://127.0.0.1:1",
      "--out",
      path.join(dir, "catalog.json"),
      "--auth-config",
      config,
    ]);
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("literal secrets");
    expect(result.stderr).not.toContain("super-secret-value");
    expect(result.stdout).not.toContain("super-secret-value");

    const missingEnv = path.join(dir, "auth-env.json");
    await writeFile(
      missingEnv,
      JSON.stringify({
        mode: "force-login",
        credentialsEnv: { username: "MISSING_4D_USER", password: "MISSING_4D_PASS" },
      }),
      { mode: 0o600 },
    );
    const envResult = await runCli([
      "catalog",
      "pull",
      "--url",
      "http://127.0.0.1:1",
      "--out",
      path.join(dir, "catalog.json"),
      "--auth-config",
      missingEnv,
    ]);
    expect(envResult.code).toBe(4);
    expect(envResult.stderr).toContain("Environment variable");
  });

  it("pulls a catalog and diagnoses a local HTTP server", async () => {
    const server = await startFakeFourDServer();
    try {
      const dir = await tempDir();
      const out = path.join(dir, "catalog.json");
      const pulled = await runCli([
        "catalog",
        "pull",
        "--url",
        server.url,
        "--out",
        out,
        "--all",
        "--quiet",
      ]);
      expect(pulled.code).toBe(0);
      const catalog = JSON.parse(await readFile(out, "utf8")) as {
        dataclasses: Array<{ name: string }>;
      };
      expect(catalog.dataclasses[0].name).toBe("Employees");

      const doctor = await runCli(["doctor", "--url", server.url, "--json"]);
      expect(doctor.code).toBe(0);
      const report = JSON.parse(doctor.stdout) as {
        reachable: boolean;
        catalog: { accessible: boolean; dataclassCount: number };
      };
      expect(report.reachable).toBe(true);
      expect(report.catalog).toMatchObject({ accessible: true, dataclassCount: 1 });

      const bad = await runCli(["doctor", "--url", `${server.url}/bad`, "--auth-mode", "nope"]);
      expect(bad.code).toBe(2);
    } finally {
      await server.close();
    }
  });
});

async function readdirNames(dir: string): Promise<string[]> {
  const { readdir } = await import("node:fs/promises");
  return (await readdir(dir)).sort();
}
