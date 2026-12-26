import { copyFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const source = path.join(root, "contracts", "json-schema");
const target = path.join(root, "cli", "4d", "dist", "schemas");
await mkdir(target, { recursive: true });
for (const name of ["catalog-fixture.schema.json", "http-fixture.schema.json"]) {
  await copyFile(path.join(source, name), path.join(target, name));
}
