# 4D Server setup

This guide describes the minimum server contract the SDK needs and records what
was learned from the live **4D Server 21.2 build 100711** run. The runnable
reference project is in
[apps/reference-server](../apps/reference-server/README.md). Its project
sources, roles and settings were opened, compiled and executed by 4D Server; it
is no longer only a blueprint.

The live evidence is limited to a local 4D Server 21.2 over HTTP. See the
[verification record](verification.md) for the exact build and remaining gaps.
Treat any other 4D version, including the 19.8 Server build whose HTTP listener
could not start on macOS Golden Gate, or an HTTPS topology as unverified until
you run the same checks there.

## 1. REST endpoint and web server

1. Enable the 4D web server and REST access for the disposable database.
2. Use HTTPS in production. Plain HTTP is accepted only for localhost or with
   the explicit `allowInsecureHttp` development override.
3. Confirm the base URL and REST path (default `/rest`).
4. Expose only the dataclasses and functions the app needs.

For 4D Server, put the REST flag inside the standalone-server block:

```xml
<web>
  <standalone_server>
    <rest launch_at_startup="true"/>
    <configuration allowHttp="true" allow_ssl="false"
                   port_number="28080" session_mode="1"/>
  </standalone_server>
</web>
```

The server-invoked database method is **`On Server Startup`** (the single-user
`On Startup` method is not called by 4D Server). This project's method calls
`boot.4dm`, which seeds the data file and starts the web server. During the live
run port 80 was already occupied by another 4D process, so the reference
project explicitly uses 28080. With the REST flag missing or placed outside
`standalone_server`, `/rest/$catalog` returned a static 404 HTML page rather
than a 4D JSON response.

## 2. Dataclasses and keys

The live reference project implements four dataclasses:

| Dataclass | Purpose |
| --- | --- |
| `Users` | Disposable application accounts, password hashes and roles |
| `Employees` | CRUD example, a picture field and the dataclass/entity class functions |
| `Departments` | Related department rows |
| `MobileMutations` | Deduplicating inbox used by the starter push function |

The larger design blueprint in
`apps/reference-server/dataclass-blueprint.json` also names `Tasks`,
`Attachments`, `MobileDevices` and `MobileSyncState`; those are not part of the
live project yet.

Each exposed dataclass needs an ORDA primary key. The reference uses a Longint
autosequence `ID` on every table. Text primary keys produced
`PRIMARY_KEYS_ERRORS` during setup, and tables without a primary key were
invisible to ORDA. Preserve 4D's optimistic-concurrency `__STAMP`; do not write
it manually from the client.

## 3. Required classes and functions

In 4D, the datastore class must extend **`DataStoreImplementation`**. Extending
`DataStore` made the class silently unavailable (`DataClass "authentify" not
found`). The reference declares:

- `DataStore.authentify($credentials : Object) -> Object` for force-login.
- `DataStore.mobileCapabilities()` for capability discovery.
- Optional `DataStore.pushMobileMutations($args : Object)` and
  `DataStore.pullMobileChanges($args : Object)` starters.
- `Employees.mobileSearch($filter : Text; $top : Integer) -> EntitySelection`.
- `EmployeesEntity.touch()` for an entity-level function.

A 4D class function's REST JSON array elements map to separate declared
parameters. For example, `pushMobileMutations` takes one object parameter, so
the HTTP body is `[{ "mutations": [...] }]`, not `{ "mutations": [...] }`. The
SDK's `client.functions.datastore(name, [arg])` builds that array.

Use 4D's `&` and `|` boolean operators in 4D code. `&&`, `||`, and `Null(...)`
caused compile errors in this build. Compare with `$value # Null` instead.

Expose only functions the application needs and keep a client-side allowlist for
anything that can mutate data. Never expose arbitrary functions to UI code.

## 4. Authentication, sessions and roles

Pick one mode:

- **Force-login**: implement `authentify`, validate credentials, then call
  `Session.setPrivileges(New object("roles"; $role))` and return the identity
  object. This was verified against the live reference project.
- **Directory**: enable 4D users and `$directory/login`; confirm the returned
  cookie is persisted by the platform. This and its logout behavior were not
  verified in the live project.
- **Custom**: implement an application handshake that establishes a session
  cookie.

The reference `authentify` uses a classic `QUERY([Users]; ...)` and
`Verify password hash(...)` rather than an ORDA query, because a guest session
in force-login mode cannot read `Users` through ORDA. Its passwords are
disposable test values generated with `Generate password hash`; do not reuse
them.

`roles.json` in the reference sets `forceLogin: true` and
`restrictedByDefault: true`, with roles `admin` and `staff`. Staff can read and
execute allowed functions but cannot create/update/drop records. On this build,
a permission denial was **HTTP 401 with 4D error code 1559 or 1608**, not HTTP
403. The SDK inspects those codes/messages and maps them to `authorization`
without treating the session as expired or retrying the write. Be careful when
configuring proxies or clients that collapse all 401 responses.

The 4D Server 21.2 run used concurrent admin and staff sessions without hitting
a session cap. Production license session limits and logout behavior were not
load-tested; verify them for your deployment.

## 5. Optimistic concurrency, errors and batch writes

4D's real stale-stamp response on the tested build was HTTP **400**, not 409:

```json
{
  "__STATUS": { "status": 2, "statusText": "Stamp has changed", "success": false },
  "__ERROR": [{ "errCode": 1263, "message": "..." }]
}
```

The message is localized. The SDK maps a 400/422 response to `conflict` when it
finds the stable code 1263 or the stable status text. Keep both fields in your
own server logging; do not rely on the localized message alone.

The batch write endpoint used `POST /rest/<DataClass>?$method=update`, an array
body and `$atomic=true`. 4D returned only the **final saved entity object** for a
successful batch, even with `$asArray=true`. The SDK's `saveMany` therefore
returns `Entity<T>`, not an array of entities. A stale row in an atomic batch
caused HTTP 400/1263 and rolled back earlier row changes; this was verified.

Confirm the selection query shape (`__DATACLASS`, `__ENTITYSET`, `__SENTINEL`,
`count`, `data`) on your target build. Preserve `__KEY` and `__STAMP` in entity
responses and keep unknown fields in raw metadata.

## 6. Entity sets

Use the class-scoped path:

```text
/rest/Employees/$entityset/<entity-set-id>
```

The newer documented endpoint is global:
`POST /rest/$entityset/$release` with an array of entity-set IDs. The SDK tries
this endpoint and falls back to the legacy
`GET /rest/Employees/$entityset/<id>?$method=release` form when it receives
`not-found`. The recorded 21.2 probe used the legacy fallback; its earlier
`POST /rest/Employees/$entityset/$release` attempt was an invalid
class-scoped URL and its 404 was not a test of the global endpoint. Check which
form your build accepts.

## 7. Media

1. Upload raw picture bytes to
   `POST /rest/$upload?$rawPict=true` with the image content type. The response
   is `{ "ID": "..." }`.
2. To store the picture in a field, assign an object, for example
   `{ "photo": { "ID": "<upload-id>" } }`. Passing the bare ID string failed
   with error 1650.
3. Download from the returned deferred URI, for example
   `/rest/Employees[1]/photo?$imageformat=best&$version=2`. Send an `Accept`
   header appropriate for binary content (`*/*` or the image type), **not**
   `application/json`: on this build the latter returned an HTML page with HTTP
   200 and a 1631-byte body.
4. `$imageformat=best` returned the uploaded 1x1 PNG in the live probe.
   `$imageformat=png` returned HTTP 500 with an empty `__ERROR` array on this
   build. Do not assume every format selector is implemented.

The SDK's `media.upload` returns both `id` and a ready-to-assign
`reference: { ID }`. Its byte download path sends `Accept: */*`.

## 8. Optional mobile service contract

Vanilla 4D has no generic mobile push/pull service. If the application needs
one, implement the versioned contract in
[contracts/mobile-service/mobile-services.json](../contracts/mobile-service/mobile-services.json):

- `POST /rest/$catalog/mobileCapabilities`
- `POST /rest/$catalog/pushMobileMutations` (dedupe by `mutationId`)
- `POST /rest/$catalog/pullMobileChanges` (explicit cursor, changes, tombstones,
  `hasMore`)

The reference implementation is a starter. The live probe confirmed that the
push endpoint accepts the request and returns its acknowledgement shape, and
that pull returns an empty page with `hasMore: false`. It does **not**
implement a durable change feed, tombstones or delta sync. Do not infer delta
support from the capability list.

## 9. Seed data and reset

The reference seed is deterministic and intended for a disposable database only.
It includes employees, departments and two test users. Run `boot` against an
empty data file, or reset by deleting the `Data` folder and relaunching the
project with `--create-data`.

The disposable credentials are documented in
[apps/reference-server/README.md](../apps/reference-server/README.md). Never point
the probe or test suite at a production database.

## 10. Verification checklist

Before marking a server-mediated ledger feature `verified`, record:

1. exact 4D application version, build and reported server version
2. platforms, transport and project/data location (no secrets)
3. a reproducible script, fixture or test record
4. the 4D build-specific behavior you observed (status codes, endpoints,
   response shapes)

The current evidence and its limits are recorded in
[verification.md](verification.md) and reflected in the
[compatibility ledger](compatibility-ledger.md).
