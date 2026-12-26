#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { parseArgs } from "./args.js";
import { CliError, ExitCode, exitCodeForError, safeErrorMessage } from "./errors.js";
import { runCatalogPull } from "./commands/catalog.js";
import { runCodegen } from "./commands/codegen.js";
import { runDoctor } from "./commands/doctor.js";
import { runFixturesValidate } from "./commands/fixtures.js";
import { runCompatReport } from "./commands/compat.js";

export const CLI_VERSION = "0.1.0";

const HELP = `4d — 4D React Native / Expo SDK developer CLI (${CLI_VERSION})

Usage:
  4d doctor --url <url> [--rest-path /rest] [--auth-mode guest|force-login|directory] [--json]
  4d catalog pull --url <url> --out <file|-> [--rest-path /rest] [--all]
                  [--auth-config <file>] [--format json] [--timeout-ms <ms>]
  4d codegen --catalog <file> --out-dir <dir> [--style interface|type]
             [--long64 string|bigint] [--date string|date] [--unknown unknown|any]
             [--relations deferred|expanded-union] [--strict] [--clean]
  4d fixtures validate --dir <dir> [--schema-version <version>]
  4d compat report --ledger <file> [--format markdown|json] [--out <file>]

Global flags:
  --help, --version, --quiet, --verbose, --no-color

Exit codes:
  0 success, 1 general, 2 invalid arguments, 3 network, 4 authentication,
  5 protocol, 6 schema/catalog validation, 7 filesystem, 8 compatibility

Auth config files contain environment variable references only, for example:
  { "mode": "directory", "credentialsEnv": { "username": "FOURD_USER", "password": "FOURD_PASS" } }
Never place literal passwords, usernames or tokens in the file.
`;

export async function main(argv: readonly string[]): Promise<number> {
  if (argv.includes("--version") && argv.length <= 1) {
    process.stdout.write(`${CLI_VERSION}\n`);
    return ExitCode.Success;
  }
  let args;
  try {
    args = parseArgs(argv);
  } catch (error) {
    process.stderr.write(`error: ${(error as Error).message}\n`);
    return ExitCode.InvalidArguments;
  }
  if (args.flags.help === true || args.command === "" || args.command === "help") {
    process.stdout.write(HELP);
    return args.command === "" && argv.length > 0 && args.flags.help !== true ? ExitCode.InvalidArguments : ExitCode.Success;
  }
  try {
    switch (args.command) {
      case "doctor":
        return await runDoctor(args);
      case "catalog":
        if (args.subcommand === "pull") return await runCatalogPull(args);
        throw new CliError("Usage: 4d catalog pull --url <url> --out <file>", ExitCode.InvalidArguments);
      case "codegen":
        return await runCodegen(args);
      case "fixtures":
        if (args.subcommand === "validate") return await runFixturesValidate(args);
        throw new CliError("Usage: 4d fixtures validate --dir <dir>", ExitCode.InvalidArguments);
      case "compat":
        if (args.subcommand === "report") return await runCompatReport(args);
        throw new CliError("Usage: 4d compat report --ledger <file>", ExitCode.InvalidArguments);
      default:
        throw new CliError(`Unknown command: ${args.command}`, ExitCode.InvalidArguments);
    }
  } catch (error) {
    process.stderr.write(`error: ${safeErrorMessage(error)}\n`);
    return exitCodeForError(error);
  }
}

const invokedDirectly =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href;

if (invokedDirectly) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      process.stderr.write(`fatal: ${safeErrorMessage(error)}\n`);
      process.exitCode = ExitCode.General;
    },
  );
}
