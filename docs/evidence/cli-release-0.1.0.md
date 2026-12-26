# Acceptance evidence: standalone CLI 0.1.0

- Date: 2026-12-26 UTC / 2026-12-27 Asia/Tokyo
- Repository: `miyako/4d-expo`
- Workflow run: <https://github.com/miyako/4d-expo/actions/runs/51967072761>
- Commit: `8a5fb6a05d8799ce88ce3c15e1e60d6572b5ca16`
- Mode: `workflow_dispatch`, `publish=false`
- Result: all jobs completed successfully; **no GitHub release or tag was created**

The test, Linux x64/arm64, Windows build, central Windows signing, macOS and
assemble jobs all passed. The macOS job ran on a temporary self-hosted Mac
because GitHub-hosted macOS capacity was constrained; that runner was removed
and the workflow was restored to `macos-15` after the run.

## macOS

- Universal arm64 + x86_64 executable, hardened runtime, JIT entitlements from
  `packaging/macos-entitlements.plist`.
- `codesign --verify --strict --verbose=2`: `valid on disk` and
  `satisfies its Designated Requirement`.
- Authority: Developer ID Application, team `Y69CWUC25B`.
- `notarytool`: `Processing complete`, status `Accepted`, submission
  `a83e0c00-a85b-43e9-83b0-d568aa929007`.
- Both slices ran: arm64 `4d --version` and `arch -x86_64 4d --version`
  returned `0.1.0`.

## Windows

- Built without OIDC permission, then signed by the pinned central workflow
  `miyako/4d-windows-signing/.github/workflows/sign-windows.yml@64b109de5473650452815bffe045dc2006abfaf4`.
- Signer log: `Successfully signed`; signature verification step passed;
  signed artifact ID `17918939072`.
- Signer subject: `CN=株式会社フォーディー・ジャパン, O=株式会社フォーディー・ジャパン, L=渋谷区, S=Tokyo-to, C=JP`.
- RFC 3161 timestamp was present.
- Signed `4d.exe` SHA-256:
  `e0b546fc658af863ce0a6034e20f5be21889fda69364f19c328d9c219dea7260`.
- The unsigned build ran `--version` and fixture validation on Windows. The
  final signed executable was verified by the central signer but was not
  separately executed on Windows in this run.

## Release assets (not published)

```text
686a27cfccb8177f4fb527895732b23db5f7d87433e6d646b4895503d65cbb02  ./4d-cli-0.1.0-linux-arm64.tar.gz
ad4a74ae55f75fa4dcdc44e9d4000373f7468b42a481b4b0b4d369ba0e4efea2  ./4d-cli-0.1.0-linux-x64.tar.gz
23a000793fb2a88730e9d9e0b6fd5176aaa5745b5cc92143fff2d3fdb9f7ad70  ./4d-cli-0.1.0-macos-universal.zip
2f6825d8ecbb6bd1048e8e06232eff89cb5a64e0a28064a77f4da8bd63ab410e  ./4d-cli-0.1.0-windows-x64.zip
```

`shasum -a 256 -c SHA256SUMS` passed for all four archives.

To publish the verified version, dispatch the workflow again with
`publish=true` from `main`.
