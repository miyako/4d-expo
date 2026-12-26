# Architecture

## Goals

The SDK gives React Native and Expo applications typed access to a 4D REST
server without coupling the transport, persistence or UI framework to a single
platform. Everything that touches the network, cookies, credentials, storage or
the clock is injected.

```
application UI
   │
   ├── @4d/react       provider + hooks (optional)
   │       │
   ├── @4d/offline     cache, outbox, conflicts, attachments, sync (optional)
   │       │
   └── @4d/mobile      convenience re-exports
           │
       @4d/core        client, URI, auth, ORDA, media, errors
           │
       injected transport + cookie store + credentials + storage
           │
   fetch (Node/browser)  or  @4d/expo adapters  or  custom platform adapters
```

## Package dependency rules

- `@4d/core` depends only on the platform-neutral Fetch/Response/AbortSignal
  contract supplied by the transport. It has no React, React Native, Expo or
  Node-builtin import in its runtime entry point.
- `@4d/expo` imports optional Expo modules dynamically (`expo-secure-store`,
  `expo-sqlite`, `expo-file-system`, `@react-native-community/netinfo`,
  `expo-image-picker`) and fails with a typed capability error when a module is
  not present in the runtime.
- `@4d/react` has `react` as a peer dependency and never bundles it.
- `@4d/offline` is framework-agnostic and owns the storage interfaces.
- `@4d/mobile` only re-exports; it contains no protocol logic.
- `@4d/codegen` depends only on the catalog shape; the CLI depends on `core`
  and `codegen`.

## Request pipeline

1. `RestUriBuilder` validates a restricted base URL, normalizes the REST path,
   preserves `$`-prefixed 4D endpoints, percent-encodes each path segment once
   and serializes query values once.
2. `FourDClient` creates a request with an operation label and context.
3. The auth manager attaches the cookie (via the injected `CookieStore`).
4. The transport performs the request and returns status, headers, body and raw
   bytes.
5. Responses are decoded into typed errors or data. Raw unknown fields remain
   available in `*.raw` metadata.
6. On `401`, only an idempotent GET may trigger one single-flight re-auth and
   one retry. Writes do not retry; network/timeout failures on writes become
   `unknown-outcome`.

## Core modules

- **URI**: `RestUriBuilder` with catalog, data-class, entity, attribute,
  data-class function, entity function, entity-set, singleton, upload and
  directory login/logout builders.
- **Transport**: `HttpTransport` interface plus `createFetchTransport`.
- **Auth/session**: mode-specific login backends (`force-login`, `directory`,
  `custom`, `guest`), single-flight login/restore/validate, expiry tracking and
  `notifyUnauthorized`.
- **Context**: serializable app context (application/server/user/tenant),
  distributed to requests and scope decisions.
- **Catalog**: `catalog.get()`, `catalog.getAll()`, normalized data classes and
  raw JSON retention.
- **ORDA**: data-class query/create/update/delete/function calls, entity
  get/update/attribute access/entity functions, selection metadata, entity
  sets, singleton access and media upload/download.
- **Errors**: `FourDError` with stable kinds, retryability, operation labels and
  redaction in serialization.

## Auth retry and concurrency

`DefaultAuthManager` holds one in-flight login and one in-flight validation.
Concurrent callers await the same promise. A 401 response calls
`notifyUnauthorized`; the client then makes at most one re-authentication
attempt only for `GET` requests. A retry storm cannot occur because the retry
is explicitly bounded and re-authenticated requests do not enter the retry
path again.

## Offline boundary

The offline package never reaches into `core` internals. It consumes:

- an `OfflineStore` transaction interface (memory or SQL),
- a scope function for application/server/user/tenant isolation,
- a mutation executor that is usually `createDataClassExecutor(client)`,
- optional read cache and optional `SyncProvider`.

SQL schema columns use non-null empty-string sentinels for anonymous user and
tenant scopes. This makes uniqueness and query predicates portable across
SQLite versions and avoids `NULL` equality traps.

## Error model

`FourDError.kind` is one of:

`network`, `timeout`, `unknown-outcome`, `authentication`, `session-expired`,
`forbidden`, `not-found`, `conflict`, `validation`, `protocol`, `unsupported`,
`aborted`, `cancelled`, `unavailable`, `unknown`.

`details.retryable` is advisory. The outbox uses it to classify
`retryable-error` versus `blocked`; no background loop retries by itself.
Serialized errors always redact `authorization`, `cookie`, `password`, `token`,
`secret` and session-bearing fields.

## Verification architecture

Automated Node tests cover pure client behavior, recorded request/response
fixtures and a local HTTP server double. A local 4D Server 21.2 instance was
also used to verify the core protocol and media path.
Device-specific behavior and server features outside that live probe remain
`provisional` in the [compatibility ledger](compatibility-ledger.md); see the
[verification record](verification.md).
