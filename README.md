# 4D React Native + Expo SDK

A framework-agnostic 4D REST/ORDA client for React Native and Expo, with a
React hooks layer, durable offline queueing, Expo adapters, catalog code
generation, and a `4d` developer CLI.

This repository is an implementation of the supplied SDK assignment. The
automated suite runs in Node against recorded protocol fixtures and a local
HTTP double. A set of protocol features is also verified against a live local
**4D Server 21.2 (build 100711)** instance running the project in
[apps/reference-server](apps/reference-server/README.md); see the
[verification record](docs/verification.md) and
[compatibility ledger](docs/compatibility-ledger.md). **Native iOS/Android
device behavior was not verified**, so those rows remain `provisional`.

## Requirements

- Node.js 20+ (this checkout was verified on Node 26.13.1)
- pnpm 9 (verified with 9.15.9)
- For the Expo example: the dependencies pinned in
  [apps/example-expo/package.json](apps/example-expo/package.json). Its Metro
  JavaScript bundles were exported successfully, but no native app or device
  build was produced.

## Install, build, test

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm test
```

`pnpm test` builds the workspaces and runs the full Vitest suite from
`@4d/test-suite`:

- unit tests for URI builders, errors, auth/session behavior, offline storage,
  codegen, React hooks and the CLI
- protocol replay of every recorded HTTP fixture
- integration tests against a local HTTP 4D double (login, cookies, CRUD,
  stale-stamp conflicts, 401 retry, outbox replay)
- CLI end-to-end tests (fixtures, catalog pull, doctor, codegen, compat report)

`pnpm test:device` prints the manual device checklist; it deliberately does not
claim to run device tests. See [docs/verification.md](docs/verification.md) for
the exact automated results and their limits.

## Live 4D verification

The live server used in this checkout was **4D Server 21.2 build 100711** at
`/Applications/4D 21.2/4D Server.app`. Its `On Server Startup` database method
seeds the data and calls `WEB START SERVER`; the REST server listens on HTTP
port 28080. It uses disposable test accounts and has no production data.

```bash
cd apps/reference-server
rm -rf Data && mkdir Data
"/Applications/4D 21.2/4D Server.app/Contents/MacOS/4D Server" \
  --project "$PWD/Project/ReferenceServer.4DProject" \
  --data "$PWD/Data/ReferenceServer.4dd" \
  --create-data --headless
# from another terminal, at the repository root:
pnpm probe:real
```

The probe reads the catalog, queries, creates/updates/deletes, reproduces a
stale-stamp conflict, verifies atomic rollback, calls dataclass, entity and
datastore functions, pages and releases an entity set, uploads and downloads an
image, and checks that a role without write permission is denied. It ends with
`REAL_4D_PROBE_OK`.

4D Server 19.8 was also tried on this host but cannot start its HTTP listener
on macOS Golden Gate (its port scan reports every port as in use); it was not
used for acceptance evidence. The 21.2 server was activated with the installed
4D account before the final run. Its entity-set release endpoint still requires
the SDK's legacy fallback. The full run and remaining limits are recorded in
[docs/verification.md](docs/verification.md); the
[raw probe output](docs/evidence/4d-server-21.2-probe.txt) is also checked in.

## Packages

| Package | Purpose |
| --- | --- |
| `@4d/core` | 4D REST/ORDA client, URI builder, auth manager, session, app context, catalog, data classes, entities, selections, entity sets, functions, media, typed errors and redaction |
| `@4d/expo` | Optional Expo adapters: transport, secure cookie store, secure credentials, file/protected media, network state, lifecycle, expo-sqlite |
| `@4d/react` | `FourDProvider`, query/mutation/session/context/sync hooks and optional cache/sync adapters |
| `@4d/offline` | Scoped read cache, durable outbox, conflict retention, attachment queue, sync engine, memory and SQL stores |
| `@4d/codegen` | Catalog normalization and deterministic TypeScript generation |
| `@4d/mobile` | Convenience meta-package that re-exports the runtime packages |
| `@4d/cli` (`4d`) | `doctor`, `catalog pull`, `codegen`, `fixtures validate`, `compat report` |

Dependency direction is one-way: `core` has no framework or Expo dependency;
`expo` and `react` depend on `core` (and `expo` on `offline`); `mobile` is a
convenience facade. The Expo package imports optional modules dynamically and
declares ambient types, so the TypeScript build works without Expo installed.

## Quick start

```ts
import { createFourD, createFetchTransport, type CookieStore } from "@4d/core";

const client = createFourD({
  baseUrl: "https://example.4d.com",
  restPath: "/rest",
  serverId: "production",
  applicationId: "my-app",
  auth: { kind: "directory" },
  transport: createFetchTransport(),
  cookieStore, // supply a platform cookie store
  credentials: async () => ({ username, password }), // used for one GET re-auth attempt
});

await client.initialize();
await client.session.login({ username, password });

const employees = await client.dataClass<{ name: string }>("Employees").query({
  filter: "active = true",
  orderBy: "name",
  top: 50,
});

const selection = employees;
for (const entity of selection.entities) console.log(entity.__KEY, entity.name);
```

React:

```tsx
import { FourDProvider, useFourDQuery } from "@4d/react";

function Employees() {
  const { data, loading, error, refetch } = useFourDQuery<{ name: string }>("Employees", {
    top: 50,
    cachePolicy: "stale-while-revalidate",
  });
  return loading && !data ? <Text>Loading…</Text> : <Text>{data?.entities.length}</Text>;
}

<FourDProvider client={client} queryCache={cache} sync={syncEngine}>
  <Employees />
</FourDProvider>;
```

Offline:

```ts
const store = new MemoryOfflineStore(); // or SqlOfflineStore with a platform SqlDatabase
const cache = new OfflineCache({ store, scope: () => scope });
const outbox = new Outbox({ store, scope: () => scope });
await outbox.enqueue({ operation: "create", dataClass: "Tasks", payload: { title: "Call Ada" } });
await outbox.replay(createDataClassExecutor(client));
```

The Expo SQL store is created with `createExpoOfflineStore({ databaseName })`;
the platform adapters are intentionally opt-in.

## CLI

```bash
pnpm 4d --help
pnpm 4d doctor --url https://example.4d.com --auth-mode guest --json
pnpm 4d catalog pull --url https://example.4d.com --out catalog.json --all
pnpm 4d codegen --catalog catalog.json --out-dir src/generated --clean
pnpm 4d fixtures validate --dir fixtures
pnpm 4d compat report --ledger docs/compatibility-ledger.json --out docs/compatibility-ledger.md
```

Auth config files contain **environment-variable references only**. Literal
credentials are rejected. Example:

```json
{
  "mode": "directory",
  "credentialsEnv": { "username": "FOURD_USERNAME", "password": "FOURD_PASSWORD" }
}
```

Commands exit with a stable code (0 success, 2 arguments, 3 network,
4 authentication, 5 protocol, 6 schema/catalog, 7 filesystem, 8 compatibility).

## Contract fixtures and recorded protocol

- [contracts/uri-vectors.json](contracts/uri-vectors.json) — golden URI cases,
  including Unicode, reserved characters, repeated query values and rejections
- [contracts/json-schema/](contracts/json-schema/) — catalog, HTTP fixture and
  compatibility ledger schemas
- [fixtures/](fixtures/) — deterministic catalog, recorded response fixtures,
  error fixtures and media blobs with SHA-256 digests
- [contracts/mobile-service/](contracts/mobile-service/) — optional, versioned
  push/pull contract; no mobile services are assumed to exist on a vanilla 4D
  Server

Run `pnpm 4d fixtures validate --dir fixtures` to validate schema versions,
contained `bodyFile` paths and body hashes.

## Downloadable CLI

The [v0.1.0 release](https://github.com/miyako/4d-expo/releases/tag/v0.1.0)
contains standalone `4d` executables:

- Windows x64: `4d-cli-<version>-windows-x64.zip`
- macOS universal: `4d-cli-<version>-macos-universal.zip`
- Linux x64 and arm64: `4d-cli-<version>-linux-<arch>.tar.gz`

The executables embed Node.js 26.13.1 and its license; users do not need a
separate Node.js installation. Windows artifacts are signed through the central
`miyako/4d-windows-signing` service. macOS artifacts are Developer ID signed
and notarized with Apple's notary service. See
[docs/release.md](docs/release.md) for build and verification details and
[docs/evidence/cli-release-0.1.0.md](docs/evidence/cli-release-0.1.0.md) for
the published 0.1.0 verification run.

## What is deliberately not claimed

- Universal 4D compatibility. The live evidence covers only the named local
  4D Server 21.2 build over HTTP on macOS. Other versions, HTTPS/TLS,
  reverse-proxy/CORS behavior and production-scale sessions are not covered by
  that run; 4D Server 19.8 could not expose HTTP on this host.
- Native iOS/Android builds, device runs and cookie persistence. JavaScript
  bundle export for both platforms succeeded, but no native compilation or
  device test was performed. Use the manual checklist in
  [tests/device/run-manual-checks.mjs](tests/device/run-manual-checks.mjs) and
  record results in [docs/device-test-matrix.md](docs/device-test-matrix.md).
- Native push, geolocation, camera or picker delivery. These are app-level
  concerns; the SDK only provides media upload/download hooks.
- Delta synchronization as a universal server capability. It is available only
  through the optional `SyncProvider` contract (pull with tombstones is
  explicitly acknowledged in the provider result). The reference server's
  push/pull functions are starter endpoints; its pull feed is empty and is not
  a delta-sync implementation.

## Documentation

- [Architecture](docs/architecture.md)
- [Authentication](docs/authentication.md)
- [Offline and sync](docs/offline-sync.md)
- [Server setup and reference project](docs/server-setup.md)
- [Migration notes](docs/migration.md)
- [Security review](docs/security.md)
- [Compatibility ledger](docs/compatibility-ledger.md)
- [Device test matrix](docs/device-test-matrix.md)
- [Verification record](docs/verification.md)
- [Reference 4D project](apps/reference-server/README.md)
- [Expo example](apps/example-expo/README.md)

## License

MIT
