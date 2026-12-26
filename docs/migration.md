# Migration notes

The assignment mentioned a prototype with generic `signIn(credentials)` and
`pullChanges()` helpers. This SDK intentionally does not reproduce those as
universal server capabilities. Use the following mapping when migrating an
application or prototype.

## Authentication

| Prototype idea | SDK replacement |
| --- | --- |
| `$4d.signIn(credentials)` | Choose `auth.kind: "force-login"` (application `authentify`), `"directory"` (`$directory/login`), or `"custom"` (app handshake), then call `client.session.login(credentials)` |
| implicit logged-in state | explicit `session.state()` and `subscribe()`; state changes only after a successful server response |
| retry everything on 401 | only idempotent GET retries once after re-auth; writes fail as typed errors |
| persisted user/password | optional app `CredentialStore`; passwords are not persisted by default |
| custom mobile login service | explicit custom authenticator or the versioned optional mobile-service contract; no method is assumed to exist |

Migration checklist:

1. Decide the real auth mode for each deployment.
2. Move login UI to `useFourDSession()` (or `client.session.login`).
3. Replace hardcoded secrets with environment references or OS secure storage.
4. Update tests to assert cookie capture, cold restore and logout cleanup.

## Reads

| Prototype idea | SDK replacement |
| --- | --- |
| `getAll("Employees")` | `client.dataClass("Employees").query({ top, skip, filter, order, expand })` |
| assuming all rows returned | inspect `selection.count`, `first`, `sent` and paginate |
| untyped records | generated `DataClass` types via `4d codegen` |
| ad hoc URL strings | `RestUriBuilder` and the request pipeline; use `client.request` only for documented custom endpoints |

## Writes

| Prototype idea | SDK replacement |
| --- | --- |
| generic `save(entity)` | `create`, `update(entityWithKeyAndStamp, changes)` or `delete(key)` |
| no concurrency token | always pass `__KEY`/`__STAMP` to updates; conflicts surface as typed errors |
| offline write array | `Outbox.enqueue` with validated operations; explicit replay |
| automatic background retry | none; application decides after `unknown-outcome` reconciliation |

## Sync

| Prototype idea | SDK replacement |
| --- | --- |
| `pullChanges()` assumed on every server | optional `SyncProvider.pull` only when `supportsDeltaSync` is explicitly enabled |
| deletion by missing row | explicit tombstones in `SyncBatch` |
| cursor on client-only assumption | opaque cursor stored only after a successful pull |
| global stamp guess | do not rely on it; implement an explicit change feed and verify on the target 4D build |

## Expo and native behavior

- Replace any global cookie shim with an injected `CookieStore`; use
  `createSecureCookieStore` with a real secure-store backend and a development
  build for cookie persistence.
- Replace WebView/browser-specific storage with `SqlOfflineStore` over
  `expo-sqlite` or the application's own database.
- Do not claim Expo Go supports custom native modules. Missing optional modules
  produce capability errors; test them on a development build.
- Move file/photo capture to Expo modules and pass the resulting URI/bytes to
  the media client. The SDK does not own camera or picker permissions.

## Behavior that changes deliberately

- Functions are not automatically queueable offline.
- A failed write is not retried automatically.
- A 401 on a write is never retried.
- Sign-out clears local session material; server session revocation is opt-in
  and best-effort.
- Offline data is scoped by user and tenant; switching accounts does not
  automatically merge or replay another account's queue.
- Push notifications, geolocation and camera are application integrations, not
  SDK guarantees.
