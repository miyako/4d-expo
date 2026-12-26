# Acceptance evidence: standalone CLI 0.1.0

- Date: 2026-12-26 UTC / 2026-12-27 Asia/Tokyo
- Repository: `miyako/4d-expo`
- Published release: <https://github.com/miyako/4d-expo/releases/tag/v0.1.0>
- Published at: 2026-12-26T16:13:43Z
- Workflow run: <https://github.com/miyako/4d-expo/actions/runs/51972761168>
- Commit: `8cb3233c92ac614301c8a8f868789ad01c2f4cb6`
- Mode: `workflow_dispatch`, `publish=true`
- Result: all jobs completed successfully and the release was published

The test, Linux x64/arm64, Windows build, central Windows signing, macOS and
assemble jobs all passed. The macOS job ran on a temporary self-hosted Mac
because GitHub-hosted macOS capacity was constrained; that runner was removed
and the workflow was restored to `macos-15` after the release.

## macOS

- Universal arm64 + x86_64 executable, hardened runtime, JIT entitlements from
  `packaging/macos-entitlements.plist`.
- `codesign --verify --strict --verbose=2`: `valid on disk` and
  `satisfies its Designated Requirement`.
- Authority: Developer ID Application, team `Y69CWUC25B`.
- `notarytool`: `Processing complete`, status `Accepted`, submission
  `cc6d95d8-bf15-4ddd-abb0-0f6296528bfa`.
- Both slices ran: arm64 `4d --version` and `arch -x86_64 4d --version`
  returned `0.1.0`.

## Windows

- Built without OIDC permission, then signed by the pinned central workflow
  `miyako/4d-windows-signing/.github/workflows/sign-windows.yml@64b109de5473650452815bffe045dc2006abfaf4`.
- Signer log: `Successfully signed`; signature verification step passed.
- Signer subject: `CN=株式会社フォーディー・ジャパン, O=株式会社フォーディー・ジャパン, L=渋谷区, S=Tokyo-to, C=JP`.
- RFC 3161 timestamp was present.
- Signed `4d.exe` SHA-256:
  `a58bb1977030b64c9e892baa3ce697cfb904b0231c49a588360adfce7bac9932`.
- The unsigned build ran `--version` and fixture validation on Windows. The
  final signed executable was verified by the central signer but was not
  separately executed on Windows in this run.

## Published release assets

```text
b3e4e615b5b5c3f813ac2d3861ef363c25e7c8bc09d4866aab8c6fa2be11079e  ./4d-cli-0.1.0-linux-arm64.tar.gz
36dc3cd01382d5692e823b505f8bb3005f2390742dc39278f360a6947bace92c  ./4d-cli-0.1.0-linux-x64.tar.gz
d9a683817735cbb067f12b842b5d9eae9a0b9408562dfa970774ce4158c93956  ./4d-cli-0.1.0-macos-universal.zip
98a762c865337812cda2140130f1803a9571a4987d8940b006a4df2d1a2c9a8f  ./4d-cli-0.1.0-windows-x64.zip
```

`shasum -a 256 -c SHA256SUMS` passed for all four archives downloaded from
the published release.
