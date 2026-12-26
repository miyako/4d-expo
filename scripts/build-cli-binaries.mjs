#!/usr/bin/env node
/**
 * Build standalone `4d` CLI executables with Node's Single Executable
 * Application support. The JavaScript bundle is architecture-independent;
 * each target embeds it into the official Node.js runtime for that platform.
 *
 * Usage: node scripts/build-cli-binaries.mjs <target>
 * Targets: darwin-universal, windows-x64, linux-x64, linux-arm64
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const NODE_VERSION = "26.13.1";
const NODE_BASE = `https://nodejs.org/dist/v${NODE_VERSION}`;
const CACHE = process.env.FOURD_NODE_CACHE ?? path.join(os.homedir(), ".cache", "4d-expo-node");
const OUT = path.join(ROOT, "build", "cli-binaries");
const SCHEMA_NAMES = ["catalog-fixture.schema.json", "http-fixture.schema.json"];

const currentSeaEnabled = Boolean(
  process.config.variables?.single_executable_application,
);
const target = process.argv[2];
const targets = {
  "darwin-universal": { os: "darwin", arches: ["arm64", "x64"], binary: "4d" },
  "windows-x64": { os: "win", arches: ["x64"], binary: "4d.exe" },
  "linux-x64": { os: "linux", arches: ["x64"], binary: "4d" },
  "linux-arm64": { os: "linux", arches: ["arm64"], binary: "4d" },
};
const spec = targets[target];
if (!spec) {
  throw new Error(`Unknown target ${JSON.stringify(target)}. Expected: ${Object.keys(targets).join(", ")}`);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    stdio: options.capture ? "pipe" : "inherit",
    encoding: "utf8",
    cwd: options.cwd ?? ROOT,
    env: { ...process.env, ...options.env },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = options.capture ? `\n${result.stdout}\n${result.stderr}` : "";
    throw new Error(`${command} ${args.join(" ")} exited with status ${result.status}${detail}`);
  }
  return result.stdout?.trim();
}

async function sha256(file) {
  return createHash("sha256").update(await readFile(file)).digest("hex");
}

async function nodeExecutable(platform, arch, { acceptCurrent = true } = {}) {
  const currentPlatform = platform === "win" ? "win32" : platform;
  const current = process.platform === currentPlatform && process.arch === arch;
  if (acceptCurrent && current && currentSeaEnabled && process.versions.node === NODE_VERSION) {
    return process.execPath;
  }
  const packagePlatform = spec.os;
  const name = `node-v${NODE_VERSION}-${platform}-${arch}`;
  const dir = path.join(CACHE, name);
  const binary = path.join(dir, platform === "win" ? "node.exe" : "bin/node");
  if (existsSync(binary)) return binary;

  await mkdir(CACHE, { recursive: true });
  const archiveName = `${name}.${platform === "win" ? "zip" : "tar.gz"}`;
  const archive = path.join(CACHE, archiveName);
  if (!existsSync(archive)) {
    console.log(`Downloading ${NODE_BASE}/${archiveName}`);
    run("curl", ["-fsSL", "-o", archive, `${NODE_BASE}/${archiveName}`]);
  }
  if (archiveName.endsWith(".zip")) {
    if (process.platform === "win32") {
      run("powershell", ["-NoProfile", "-Command", `Expand-Archive -LiteralPath '${archive}' -DestinationPath '${dir}' -Force`]);
    } else {
      run("unzip", ["-q", "-o", archive, "-d", CACHE]);
    }
  } else {
    run("tar", ["-xzf", archive, "-C", CACHE]);
  }
  if (!existsSync(binary)) throw new Error(`Node executable not found at ${binary}`);
  return binary;
}

async function buildBundle(workDir) {
  const outfile = path.join(workDir, "4d.mjs");
  await build({
    entryPoints: [path.join(ROOT, "cli", "4d", "src", "bin.ts")],
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node26",
    outfile,
    logLevel: "warning",
  });
  return outfile;
}

async function seaConfig(workDir, slice, executable, output) {
  const config = {
    main: path.join(workDir, "4d.mjs"),
    mainFormat: "module",
    executable,
    output,
    assets: Object.fromEntries(
      SCHEMA_NAMES.map((name) => [name, path.join(ROOT, "contracts", "json-schema", name)]),
    ),
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
  };
  const configPath = path.join(workDir, `sea-${slice}.json`);
  await writeFile(configPath, JSON.stringify(config, null, 2));
  return configPath;
}

await mkdir(OUT, { recursive: true });
const workDir = await mkdtemp(path.join(os.tmpdir(), "4d-expo-sea-"));
try {
  await buildBundle(workDir);
  let seaBuilder = process.env.FOURD_SEA_NODE;
  if (!seaBuilder) {
    if (currentSeaEnabled) {
      seaBuilder = process.execPath;
    } else {
      const platform = process.platform === "win32" ? "win" : process.platform;
      seaBuilder = await nodeExecutable(platform, process.arch, { acceptCurrent: false });
      console.log(`Using official Node.js ${NODE_VERSION} at ${seaBuilder} for SEA generation`);
    }
  }
  const outputs = [];
  for (const arch of spec.arches) {
    const executable = await nodeExecutable(spec.os, arch);
    const output = path.join(workDir, `4d-${arch}${spec.binary.endsWith(".exe") ? ".exe" : ""}`);
    const configPath = await seaConfig(workDir, arch, executable, output);
    run(seaBuilder, [`--build-sea=${configPath}`]);
    outputs.push(output);
  }

  let finalBinary;
  if (target === "darwin-universal") {
    finalBinary = path.join(OUT, spec.binary);
    run("lipo", ["-create", ...outputs, "-output", finalBinary]);
  } else {
    finalBinary = path.join(OUT, spec.binary);
    await copyFile(outputs[0], finalBinary);
  }
  if (!spec.binary.endsWith(".exe")) await chmod(finalBinary, 0o755);
  await copyFile(path.join(ROOT, "third-party", "nodejs", "LICENSE"), path.join(OUT, "NODE-LICENSE.txt"));
  const digest = await sha256(finalBinary);
  console.log(`Built ${path.relative(ROOT, finalBinary)} (${digest})`);
} finally {
  await rm(workDir, { recursive: true, force: true });
}
