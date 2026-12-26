# Verification record

Environment: macOS host, Node 26.13.1, pnpm 9.15.9, TypeScript 5.9.3,
Vitest 2.1.9. Live-server checks were run on 2026-12-26 (Asia/Tokyo) with a
local **4D Server 21.2 build 100711** installation. No simulator or physical
iOS/Android device was available.

## Commands that passed

| Command | Result |
| --- | --- |
| `pnpm install` | Workspace resolved; 10 workspace projects |
| `pnpm build` | All packages plus the Expo example TypeScript check completed |
| `pnpm typecheck` | All workspace projects passed |
| `pnpm test` | 10 test files, 80 tests passed (unit, protocol replay, local HTTP integration, CLI) |
| `node cli/4d/dist/bin.js fixtures validate --dir fixtures` | `fixtures ok: 1 catalog file(s), 12 HTTP request(s)` |
| `npx expo config --type public --json` (example app) | Valid public config, Expo SDK 58.0.0 |
| `npx expo export --platform android` | Android JS bundle exported (692 modules) |
| `npx expo export --platform ios` | iOS JS bundle exported (694 modules) |
| `pnpm test:device` | Printed checklist and explicitly reported NOT RUN |
| `pnpm probe:real` against local 4D Server 21.2 | Completed; ended `REAL_4D_PROBE_OK` |

The Expo configuration used the versions resolved by pnpm: Expo 58.1.5,
React Native 0.89.1 and React 19.3.1. These were installed for the example and
are not claimed as the only supported combinations.

## Live 4D run

The disposable project is in
[apps/reference-server](../apps/reference-server). It was launched as 4D Server
21.2, headlessly, with its own data file:

```bash
"/Applications/4D 21.2/4D Server.app/Contents/MacOS/4D Server" \
  --project "$PWD/Project/ReferenceServer.4DProject" \
  --data "$PWD/Data/ReferenceServer.4dd" \
  --create-data --headless
```

4D Server invokes the `On Server Startup` database method (not the single-user
`On Startup` method). Both call `boot.4dm`, which seeds a new data file and
executes `WEB START SERVER` on HTTP port 28080. Transport: plain HTTP on
`127.0.0.1:28080`, REST path `/rest`. Authentication is force-login through
`POST /rest/$catalog/authentify`; roles and privileges are defined in
`Project/Sources/roles.json`. The probe is
[scripts/probe-real-fourd.mjs](../scripts/probe-real-fourd.mjs); its raw output
from this run is in
[4d-server-21.2-probe.txt](evidence/4d-server-21.2-probe.txt).

The installed 21.2 Server required one interactive 4D-account activation before
it would start; the final run used that activated installation. A separate 4D
process on this Mac already held port 80, so the reference project uses 28080.
The 4D Server 19.8 build was also tried: it executed `On Server Startup` and its
SQL listener started, but its HTTP listener failed on this macOS (Golden Gate)
with error 1030 for every port tried. It therefore supplied no REST evidence
and is not part of the acceptance result.

Observed, SDK-mediated results:

- Admin force-login succeeded and the session cookie was reused for later
  requests.
- `$catalog` and `$catalog/$all` returned `Employees`, `Departments`, `Users`
  and `MobileMutations`.
- Selection query with filter, ordering and `top` returned the expected seeded
  names; create, update, get and delete worked; deleting a missing key mapped to
  `not-found`.
- A stale update returned HTTP 400 with `__STATUS.statusText` equal to
  `"Stamp has changed"` and error code 1263. The SDK maps it to `conflict`
  (rather than validation) and carries the stable code.
- A batch update with `$atomic=true` updated both rows. When the second row was
  stale, 4D returned HTTP 400/1263, the first row was rolled back, and the SDK
  consumed the real response shape (only the final entity object).
- Datastore, dataclass and entity class functions worked. The starter
  `pushMobileMutations` endpoint accepted a mutation twice and
  `pullMobileChanges` returned the documented empty page; this is not a durable
  offline-sync implementation.
- Entity-set open/page used
  `/rest/Employees/$entityset/<id>`. The SDK's release call targets the global
  `POST /rest/$entityset/$release` endpoint and falls back to the legacy
  `GET /rest/<DataClass>/$entityset/<id>?$method=release` when that endpoint is
  absent. The recorded probe succeeded through the legacy fallback; its earlier
  `POST /rest/Employees/$entityset/$release` attempt was an invalid
  class-scoped URL, not a test of the global endpoint.
- A raw PNG upload returned an ID. Assigning `{ ID: "<id>" }` to the Employee
  `photo` field and downloading with `$imageformat=best` returned the original
  68-byte, 1x1 PNG. 4D returns an HTML page with HTTP 200 if the client sends
  `Accept: application/json` to the binary endpoint; the SDK now sends `*/*`
  for byte downloads.
- Staff could read but its create attempt was denied by 4D with HTTP 401 and
  error code 1559. The SDK classified this as `authorization` instead of
  `session-expired`, did not re-authenticate, and kept the session.

## What the automated tests cover

- URI construction and escaping, including literal `$` endpoints and query
  override/repeat rules.
- Typed errors, redaction and session/auth state transitions.
- One-time GET re-auth retry and no automatic write retries.
- Recorded protocol fixtures, including login, query, CRUD, stale stamp,
  function, entity-set and media responses.
- Local HTTP 4D double: cookie-backed session, cold session rotation, CRUD,
  stale conflict, entity-set paging/release and outbox replay.
- SQL and memory offline stores, scope isolation, outbox ordering, conflict
  drafts, unknown outcomes and attachment ordering.
- React provider/hooks, query key isolation, session sync and cache integration.
- `4d` CLI: fixtures validation, codegen, catalog pull, doctor and compatibility
  report.
- Function invocation across class/entity/datastore/singleton endpoints,
  allowlist rejection, atomic batch writes, binary image/binary uploads,
  deferred image URI query overrides and authenticated byte downloads.

## What was not verified

- No native iOS or Android build, simulator launch, physical-device run or
  Expo Go runtime check.
- No native cookie persistence check, secure-store behavior, SQLite locking on
  a device, or background/offline behavior across an OS process restart.
- No 4D Server version other than the 21.2 build named above. In particular,
  4D Server 19.8 could not expose HTTP on macOS Golden Gate.
- No HTTPS/TLS deployment, reverse proxy, cross-origin/browser CORS behavior,
  CSRF configuration, load or production-scale session behavior.
- No 4D trigger/calculation behavior, real server-side locking under concurrent
  clients, or push notification delivery.
- No entity-relational `$expand` test against 4D. Only the deferred picture
  reference was exercised.
- No BLOB assignment test: the reference project has no BLOB field. A binary
  upload returned an ID, but only the picture field was attached end to end.
- No durable delta sync: the reference pull function returns an empty feed and
  tombstones are not implemented.

## Operational notes from the live run

- The running 4D Server 21.2 instance accepted the probe's concurrent admin and
  staff sessions. No single-user session cap was involved in this run.
- The probe's invalid class-scoped `POST /rest/Employees/$entityset/$release`
  returned 404. The corrected global `POST /rest/$entityset/$release` endpoint
  has not yet been re-exercised against this live server; the release operation
  itself succeeded through the legacy fallback.
- Token and credential values used here are disposable test data and are not
  production secrets.

These limits are reflected in the
[compatibility ledger](compatibility-ledger.md). The Node suite is client
contract evidence; the live probe adds named-build server evidence. Neither is
a device compatibility result.
