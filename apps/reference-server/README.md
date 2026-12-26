# Reference 4D project

This is a **runnable 4D Server 21.2 project** created for local verification of
the SDK. It was opened, compiled and served by 4D Server on macOS. It is
disposable test material: the credentials are public test values, the data is
synthetic, and nothing here is a production authentication or sync
implementation.

The live evidence is recorded in
[docs/verification.md](../../docs/verification.md). The project was verified on
one named build over plain HTTP on localhost; other builds and deployments are
not implied.

## Contents

- `Project/ReferenceServer.4DProject` — 4D project metadata
- `Project/Sources/catalog.4DCatalog` — four ORDA tables:
  `Employees`, `Departments`, `Users`, `MobileMutations`, each with an
  autosequence numeric primary key
- `Project/Sources/Classes/DataStore.4dm` — `authentify`, capabilities, and
  starter push/pull datastore functions
- `Project/Sources/Classes/Employees.4dm` — `mobileSearch` dataclass function
- `Project/Sources/Classes/EmployeesEntity.4dm` — `touch` entity function
- `Project/Sources/methods/boot.4dm` — seeds an empty data file, then executes
  `WEB START SERVER`
- `Project/Sources/methods/seed.4dm` — deterministic employee, department and
  user seed
- `Project/Sources/DatabaseMethods/onServerStartup.4dm` — the 4D Server startup
  hook, which calls `boot`
- `Project/Sources/roles.json` — force-login and role-based write restriction
- `Project/Sources/settings.4DSettings` — web and REST settings
- `dataclass-blueprint.json` and `seed/seed-data.json` — the wider design
  blueprint; not all blueprint tables are implemented in the live project

The generated `Data`, `userPreferences.*`, `Project/DerivedData` and `WebFolder`
folders are local runtime artifacts and are not required to recreate the
project.

## Launch

From this directory:

```bash
rm -rf Data && mkdir Data
"/Applications/4D 21.2/4D Server.app/Contents/MacOS/4D Server" \
  --project "$PWD/Project/ReferenceServer.4DProject" \
  --data "$PWD/Data/ReferenceServer.4dd" \
  --create-data --headless
```

The REST server is reachable on HTTP port 28080 at
`http://127.0.0.1:28080/rest`. Adjust the application path for another 4D
install. The 4D process is long-running; use a separate terminal for the probe.
4D Server runs `On Server Startup`, not the single-user `On Startup` method, so
there is no `--startup-method` flag in this command.

From the repository root, after the server is up:

```bash
pnpm probe:real
```

The probe creates and removes its own test rows; stop and restart the 4D Server
process, and reset `Data` if you want a fresh seed, before rerunning it.

## Disposable accounts and roles

| Username | Password | Role |
| --- | --- | --- |
| `admin` | `4d-test-admin-2026` | admin: read, write, execute |
| `staff` | `4d-test-staff-2026` | staff: read and execute; writes denied |

The passwords are hashed in the seeded database with 4D's
`Generate password hash`. Replace the accounts and authentication logic before
any shared or network-accessible use.

## What the probe verifies

The script at [scripts/probe-real-fourd.mjs](../../scripts/probe-real-fourd.mjs)
covers force-login, catalog, query, CRUD, a stale-stamp conflict, an atomic
batch and rollback, dataclass/entity/datastore functions, an entity set,
picture upload/assignment/download, authorization denial and the starter
push/pull endpoints. It ends with `REAL_4D_PROBE_OK`.

Details and limits are in
[the server setup guide](../../docs/server-setup.md) and
[the verification record](../../docs/verification.md). In particular:

- The SDK's release call targets the global `POST /rest/$entityset/$release`
  endpoint and falls back to the legacy `?$method=release` form. The recorded
  probe exercised the fallback; an earlier probe attempt used an invalid
  class-scoped release URL.
- 4D Server 19.8 could not start its HTTP listener on macOS Golden Gate; the
  verified deployment is the 21.2 Server build named above.
- The pull function returns an empty starter page; it is not a delta sync.
- There is no BLOB field, so binary upload assignment was not tested here.

## Automation without a 4D server

`tests/helpers/fake-fourd-server.ts` provides a local HTTP double for CI. It
covers directory and force login, cookie injection, catalog, selection query,
create/read/update/delete, stale-stamp conflict and entity sets. It remains a
test double; use the live probe above to check a named 4D build.

## Reset and safety

Stop the 4D Server process, delete `Data`, and relaunch with `--create-data` for
a clean seed. Never point this project or the probe at a production database,
and do not reuse its test passwords.
