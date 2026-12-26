# Release process

The release workflow is [`.github/workflows/release.yml`](../.github/workflows/release.yml).
It builds standalone CLI executables from `cli/4d/src/bin.ts` with the Node.js
26.13.1 Single Executable Application format.

## Assets

| Platform | Asset |
| --- | --- |
| Windows x64 | `4d-cli-<version>-windows-x64.zip` |
| macOS universal (arm64 + x86_64) | `4d-cli-<version>-macos-universal.zip` |
| Linux x64 | `4d-cli-<version>-linux-x64.tar.gz` |
| Linux arm64 | `4d-cli-<version>-linux-arm64.tar.gz` |

`SHA256SUMS` covers all release assets. Each archive contains the `4d`
executable, `LICENSE`, `README.md` and the Node.js `NODE-LICENSE.txt` notice.

## Signing

- **Windows:** the unsigned `4d.exe` is produced on a Windows runner without
  OIDC permission, uploaded as an Actions artifact and passed by artifact ID
  and digest to the centrally pinned reusable workflow in
  `miyako/4d-windows-signing`. Node's SEA builder appends the application
  after the signed Node.js PE, invalidating the inherited certificate table;
  `scripts/clear-pe-certificate-entry.mjs` clears that table and updates the
  PE checksum before upload. The signed executable is returned as a separate
  artifact and substituted into the release zip. The repository must be listed
  in the central signing policy with the exact workflow ref, event and file
  name.
- **macOS:** the arm64 and x86_64 slices are built with the official Node.js
  runtimes, merged with `lipo`, Developer ID signed with hardened runtime and Node.js JIT
  entitlements in `packaging/macos-entitlements.plist`, then submitted to
  `notarytool`. The temporary keychain keeps the login keychain in
  the search list and the original list is restored in an `always()` cleanup
  step.

No release secrets are read by the build or test jobs. The Apple secrets are
only exposed to the macOS signing step.

## Dispatch

Releases must be dispatched from `refs/heads/main`. The requested version must
match the root and CLI package versions.

To build and sign without publishing:

```sh
gh workflow run release.yml --ref main -f version=0.1.0 -f publish=false
```

To create or replace the GitHub release:

```sh
gh workflow run release.yml --ref main \
  -f version=0.1.0 -f publish=true -f replace_existing_release=true
```

A normal hosted macOS runner is preferred. If macOS jobs stay queued, a
dedicated temporary self-hosted runner can be registered with the
`4d-expo-mac` label; remove it and restore the hosted label after the release.
The published 0.1.0 release and its verification run are recorded in
[docs/evidence/cli-release-0.1.0.md](evidence/cli-release-0.1.0.md).
