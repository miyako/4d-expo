import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

interface SeaModule {
  isSea?(): boolean;
  getAsset?(key: string, encoding: "utf8"): string;
}

/**
 * Read a contract JSON Schema. Standalone CLI builds embed these files as
 * Node SEA assets; npm installs read the copies shipped under dist/schemas.
 */
export async function readContractSchema(name: string): Promise<string> {
  const loader = (process as unknown as {
    getBuiltinModule?: (id: string) => unknown;
  }).getBuiltinModule?.("node:sea") as SeaModule | undefined;
  if (loader?.isSea?.() === true && loader.getAsset) {
    return loader.getAsset(name, "utf8");
  }
  return readFile(
    fileURLToPath(new URL(`./schemas/${name}`, import.meta.url)),
    "utf8",
  );
}
