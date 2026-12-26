# 4D SDK Compatibility Ledger

Schema: 1.0.0

| Feature | Area | Status | Tested versions | Platforms | Evidence | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| client.uri-encoding | URI and protocol | verified | n/a (pure client) | node | `contracts/uri-vectors.json` | Golden vectors cover catalog, entities, attributes, entity sets, singletons, uploads, query values, Unicode and rejections. No server is involved. |
| client.error-redaction | Errors | verified | n/a (pure client) | node | 2 evidence record(s) | Serialized errors redact auth headers, cookies and request bodies. |
| client.offline-store | Offline | verified | n/a (pure client) | node | 1 evidence record(s) | Memory and SQL stores, scoped cache, outbox state machine, attachments and conflict retention run in Node. This does not cover platform SQLite locking behavior. |
| client.codegen | Catalog and codegen | verified | n/a (pure client) | node | 1 evidence record(s) | Deterministic output, unknown type warnings, readonly metadata and manifested cleanup are exercised against the sample catalog fixture. |
| client.react-hooks | React | verified | react-test-renderer 18 | node | 1 evidence record(s) | Hook behavior is tested with a fake client. Expo rendering on a device is not covered. |
| protocol.catalog | Catalog | verified | 4D Server 21.2 build 100711 on macOS | node, macos | `fixtures/responses/http-fixtures.jsonl` | GET $catalog and $catalog/$all verified against a local 4D Server 21.2 instance; returned Employees, Departments, Users and MobileMutations. |
| protocol.entity-crud | ORDA data access | verified | 4D Server 21.2 build 100711 on macOS | node, macos | `fixtures/responses/http-fixtures.jsonl` | Query, create, update, get, delete and not-found responses verified against 4D Server 21.2. Role-restricted writes are ownership-checked by the server. |
| protocol.stale-stamp-conflict | ORDA data access | verified | 4D Server 21.2 build 100711 on macOS | node, macos | `fixtures/responses/error-stale-stamp.json` | 4D Server 21.2 returns HTTP 400 with __STATUS.statusText "Stamp has changed" and errCode 1263 (localized message). The SDK now maps it to conflict using the stable code/status text and verifies atomic rollback. |
| protocol.entity-set | ORDA data access | verified | 4D Server 21.2 build 100711 on macOS | node, macos | 2 evidence record(s) | Open and page verified with the class-scoped /rest/<DataClass>/$entityset/<id> URL. Entity-set release uses the global POST /rest/$entityset/$release endpoint and falls back to legacy GET ?$method=release. The live 21.2 probe succeeded through the fallback; the corrected global endpoint has not been re-exercised. |
| auth.force-login | Authentication | verified | 4D Server 21.2 build 100711 on macOS | node, macos | `fixtures/responses/http-fixtures.jsonl` | POST $catalog/authentify with a JSON argument array, session cookie, identity extraction and role establishment verified against 4D Server 21.2. The reference project uses disposable credentials only. |
| auth.directory-login | Authentication | provisional | — | node | `fixtures/responses/http-fixtures.jsonl` | Directory login headers and Set-Cookie capture are covered locally. Real server cookie flags are unconfirmed. |
| auth.reauth-once | Authentication | provisional | — | node | 2 evidence record(s) | Only idempotent GET retries after one re-authentication. Writes map 401 to a typed session error. Verified only with a fake transport/server. |
| auth.cookie-persistence-device | Authentication | provisional | — | ios, android | 1 evidence record(s) | Manual device script exists but was not run: no iOS/Android device or simulator was available. Expo Go cookie limitations are documented. |
| protocol.media-upload | Media | verified | 4D Server 21.2 build 100711 on macOS | node, macos | `fixtures/media/sample-image.png` | Raw picture upload, {ID} reference assignment, deferred image URI and protected PNG download verified against 4D Server 21.2. Binary $upload returned an ID, but the reference project had no BLOB field to confirm assignment. Downloads require an Accept header other than application/json. |
| offline.outbox | Offline | verified | n/a (pure client) | node | 2 evidence record(s) | Durable ordering, retry classification, conflict/unknown-outcome handling and scoped replay are tested locally. |
| offline.sync-delta | Offline sync | unsupported | — | ios, android, node | — | Delta pull/tombstones are not assumed to exist on 4D. They are optional through the explicit SyncProvider and mobile-service contract. |
| mobile-services.push-pull | Mobile service contract | unsupported | — | ios, android, node | — | No built-in mobile services are exposed. Applications must implement the versioned contract in contracts/mobile-service. The reference project includes starter endpoints only. |
| device.push-notifications | Device capabilities | unsupported | — | ios, android | — | Remote push delivery is application/server-specific and outside the SDK runtime. |
| device.camera-location-picker | Device capabilities | unsupported | — | ios, android | — | Applications capture these via Expo modules and pass resulting files to the media client. |
| expo.runtime-adapters | Expo integration | provisional | — | ios, android | 1 evidence record(s) | Adapters compile and expose capability errors; no development build was produced or device-tested in this environment. |
| expo.go-cookie-persistence | Expo integration | provisional | — | ios, android | 1 evidence record(s) | Expo Go is not advertised to persist HttpOnly cookies. Use a development build and verify on device. |
| protocol.functions | Functions | verified | 4D Server 21.2 build 100711 on macOS | node, macos | `fixtures/responses/http-fixtures.jsonl` | Datastore, dataclass and entity class functions verified against 4D Server 21.2. The starter push/pull datastore functions acknowledge input and return the documented empty page; delta sync is not implemented. Singleton functions are covered only by local tests because the reference project has no singleton. |
| protocol.atomic-batch | Data writes | verified | 4D Server 21.2 build 100711 on macOS | node, macos | `fixtures/responses/http-fixtures.jsonl` | 4D Server 21.2 batch update with $atomic=true verified: both rows are written, a stale second row yields HTTP 400 and rolls back the first row. 4D returns only the final saved entity, so saveMany returns Entity<T>, not an array. |
| protocol.deferred-relations | Relations | provisional | — | node | `fixtures/responses/http-fixtures.jsonl` | Deferred relation objects remain untouched unless $expand is requested. The real probe attached a deferred picture, but entity relation expansion was not exercised on 4D. |

## Summary

- verified: 14
- provisional: 6
- divergent: 0
- unsupported: 4
