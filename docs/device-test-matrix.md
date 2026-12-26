# Device test matrix

**Status: NOT RUN.** No physical iOS/Android device, simulator, development
build or real 4D Server was available in the environment where this SDK was
implemented. This matrix is a template for recording real results; it is not
evidence that those checks passed.

Run `pnpm test:device` to print the full manual steps. Use
`tests/device/run-manual-checks.mjs` as the source for each check.

## Environment record

Record these fields for every run:

| Field | Value |
| --- | --- |
| Date | |
| Tester | |
| 4D Server version/build | |
| Server OS | |
| REST path / auth mode | |
| Expo SDK version | |
| React Native version | |
| Development build ID | |
| Device model + OS version | |
| Transport/cookie adapter | |

## Required checks

| Check | iOS | Android | Notes |
| --- | --- | --- | --- |
| DEV-01 Development build installs and launches | ☐ not run | ☐ not run | |
| DEV-02 Directory login + cookie persistence across cold restart | ☐ not run | ☐ not run | |
| DEV-02b Invalidated session returns needs-authentication | ☐ not run | ☐ not run | |
| DEV-03 Force-login + one GET re-auth; POST not retried | ☐ not run | ☐ not run | |
| DEV-04 Offline cache + ordered outbox replay | ☐ not run | ☐ not run | |
| DEV-04b Stale-stamp conflict keeps the local draft | ☐ not run | ☐ not run | |
| DEV-04c Unknown-outcome write does not duplicate on retry | ☐ not run | ☐ not run | |
| DEV-05 Image attach/upload + protected media | ☐ not run | ☐ not run | |
| DEV-06 Logout and account-switch cleanup | ☐ not run | ☐ not run | |
| Expo Go capability errors are clear | ☐ not run | ☐ not run | |
| No cookie/password/token in logs | ☐ not run | ☐ not run | |

## Evidence to attach

- server version/build and test database identity (no secrets)
- device model, OS version and development-build identifier
- debug log excerpts with sensitive values redacted
- fixture/test IDs for the protocol case being confirmed
- errors or behavior differences that require a ledger `divergent` entry

Until these rows are completed, device-mediated and runtime-specific features
remain `provisional` in [compatibility-ledger.md](compatibility-ledger.md).
Server protocol checks were also run against the local 4D Server 21.2 reference
project; those results do not imply device compatibility. See the
[verification record](verification.md).
