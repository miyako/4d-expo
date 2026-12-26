# Expo example

A small directory-login example that lists `Employees` from a 4D server.

> **Not verified on device.** This app was not installed or built in the
> environment where the SDK was produced. The Expo SDK, React Native and native
> module versions must be chosen for your supported Expo SDK release. The
> default cookie adapter cannot read `Set-Cookie` on every runtime; confirm
> persistence on a development build, and do not rely on Expo Go for HttpOnly
> cookie persistence.

## Setup

1. Use a supported Expo SDK blank TypeScript project as a base or install the
   matching Expo modules (`expo-secure-store`, `expo-sqlite`, `expo-file-system`,
   `expo-image-picker`, `@react-native-community/netinfo`) with `npx expo install`
   so versions align with your SDK.
2. Change `FOURD_BASE_URL` in `App.tsx` to your HTTPS test server and make sure
   directory login is enabled.
3. Run a development build: `npx expo run:ios` or `npx expo run:android`.
4. Sign in with a disposable test account. Do not use production credentials.

The example imports the workspace package `@4d/mobile`; outside this monorepo,
replace it with the published package versions.

Optional native features (secure cookie storage, SQLite, file and picker
support) are loaded dynamically. Missing modules produce a clear startup error
instead of crashing the JS runtime.

See [docs/device-test-matrix.md](../../docs/device-test-matrix.md) for the
manual verification steps.
