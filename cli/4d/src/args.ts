export interface ParsedArgs {
  command: string;
  subcommand?: string;
  flags: Record<string, string | boolean>;
  positionals: string[];
}

const VALUE_FLAGS = new Set([
  "url",
  "rest-path",
  "auth-config",
  "out",
  "format",
  "catalog",
  "out-dir",
  "name",
  "style",
  "long64",
  "date",
  "unknown",
  "relations",
  "auth-mode",
  "timeout-ms",
  "dir",
  "schema-version",
  "ledger",
]);

export function parseArgs(argv: readonly string[]): ParsedArgs {
  const flags: Record<string, string | boolean> = {};
  const positionals: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--") {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith("--")) {
      const eq = token.indexOf("=");
      const name = (eq >= 0 ? token.slice(2, eq) : token.slice(2)).toLowerCase();
      if (eq >= 0) {
        flags[name] = token.slice(eq + 1);
      } else if (VALUE_FLAGS.has(name)) {
        const next = argv[i + 1];
        if (next === undefined || next.startsWith("--")) {
          throw new Error(`Flag --${name} requires a value`);
        }
        flags[name] = next;
        i += 1;
      } else {
        flags[name] = true;
      }
      continue;
    }
    if (token.startsWith("-") && token.length > 1) {
      flags[token.slice(1)] = true;
      continue;
    }
    positionals.push(token);
  }
  const command = positionals[0] ?? "";
  let subcommand: string | undefined;
  let rest = positionals.slice(1);
  if (command === "catalog" || command === "fixtures" || command === "compat") {
    subcommand = rest[0];
    rest = rest.slice(1);
  }
  return { command, subcommand, flags, positionals: rest };
}

export function stringFlag(
  flags: Record<string, string | boolean>,
  name: string,
  required = false,
): string | undefined {
  const value = flags[name];
  if (value === undefined) {
    if (required) throw new Error(`Missing required flag --${name}`);
    return undefined;
  }
  if (typeof value !== "string") throw new Error(`Flag --${name} requires a value`);
  return value;
}

export function boolFlag(flags: Record<string, string | boolean>, name: string): boolean {
  return flags[name] === true || flags[name] === "true";
}
