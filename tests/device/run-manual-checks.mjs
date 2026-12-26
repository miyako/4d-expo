#!/usr/bin/env node
/**
 * Prints the manual device verification checklist.
 *
 * This script does not pretend to run device tests. There is no iOS/Android
 * device, simulator or 4D Server in this environment. Record results in
 * docs/device-test-matrix.md only after running each check on a physical
 * device with the listed build.
 */
const checks = [
  {
    id: "DEV-01",
    title: "Development build installs on iOS and Android",
    steps: [
      "Run `npx expo install expo-dev-client` and create a development build.",
      "Install it on one physical iOS device and one physical Android device.",
      "Record Expo SDK, React Native, OS and build identifiers.",
    ],
  },
  {
    id: "DEV-02",
    title: "Directory login and cookie persistence",
    steps: [
      "Point the app at an HTTPS 4D Server reference build.",
      "Log in, fully quit the app, relaunch, and confirm the session restores.",
      "Confirm no password or cookie appears in device logs.",
      "Repeat with the server session invalidated to confirm needs-authentication.",
    ],
  },
  {
    id: "DEV-03",
    title: "Force-login and session expiry",
    steps: [
      "Use POST $catalog/authentify credentials.",
      "Expire the session server-side, then issue one GET and confirm exactly one re-auth occurs.",
      "Issue a POST and confirm it is not retried and surfaces unknown-outcome/session-expired.",
    ],
  },
  {
    id: "DEV-04",
    title: "Offline cache and outbox",
    steps: [
      "Load an employee list, enable airplane mode, and relaunch to confirm the read cache.",
      "Create and update an entity offline, then toggle networking and confirm ordered replay.",
      "Force a stale __STAMP conflict and confirm the local draft is retained.",
      "Kill the app during a queued write and confirm unknown-outcome handling does not duplicate data.",
    ],
  },
  {
    id: "DEV-05",
    title: "Media and protected access",
    steps: [
      "Pick an image, attach it to a record, and upload after reconnecting.",
      "Load a protected image with the session cookie and confirm a clear error without it.",
    ],
  },
  {
    id: "DEV-06",
    title: "Logout, account switch and cleanup",
    steps: [
      "Log out and confirm session, cookie and user-scoped cache/outbox policy are enforced.",
      "Switch accounts and confirm the previous account's outbox cannot replay.",
    ],
  },
];

console.log("4D Expo SDK manual device verification checklist\n");
console.log("Status: NOT RUN. No physical device or real 4D Server was available.\n");
for (const check of checks) {
  console.log(`${check.id} — ${check.title}`);
  for (const step of check.steps) console.log(`  - ${step}`);
  console.log("");
}
console.log(
  "Only mark a ledger feature `verified` after recording server version/build, platform, transport and this check's result in docs/device-test-matrix.md.",
);
