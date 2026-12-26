# Security review

This is a design/implementation review of the SDK at the current revision. It
is not a third-party audit and does not cover the reference 4D project on a
real server.

## Transport and configuration

- HTTPS is mandatory by default. Plain HTTP is accepted only for localhost or
  when `allowInsecureHttp: true` is explicitly set for development.
- The base URL is validated; path segments reject `..`, absolute URLs and
  encoded slashes to prevent path injection.
- `applicationId` and `serverId` are local namespace identifiers, not secrets.
- Auth configs for the CLI accept environment-variable references only and
  reject literal `password`, `username`, `token`, `secret` and `credentials`
  keys. They warn when the file is readable by other users.

## Secrets at rest and in memory

- The SDK does not store passwords by default. Credential storage exists only
  through the application-supplied `CredentialStore`; the Expo secure-store
  adapter stores only keys the app explicitly writes and clears its known keys
  on logout/clear.
- Cookies are opaque session secrets. The default `CookieStore` keeps them out
  of logs and errors. The Expo adapter uses secure storage for captured
  Set-Cookie values; it does not claim Expo Go can read native cookies.
- Accepted login identity fields limited to user/privilege/expiry metadata.
  Server error payloads are normalized; secret-like keys are redacted.
- `FourDError` serialization removes `authorization`, `cookie`, `set-cookie`,
  `password`, `token`, `secret` and request-body fields. The CLI logger applies
  the same redaction. Tests assert that login failures do not leak a synthetic
  leaked token/password.

## Session handling

- One in-flight login/validation promise prevents parallel duplicate login.
- Only GET is retried after a 401, at most once, after one re-auth.
- Writes never auto-retry; timeout/network ambiguity becomes `unknown-outcome`.
- Logout clears local cookies and known stored credentials; server revocation
  is attempted only when requested and is best-effort.
- Offline stores are scoped by application/server/user/tenant with empty-string
  sentinels. Outbox replay skips mutations from another scope.

## Application responsibilities

- Enforce authorization on the 4D server. Client-side visibility is not
  authorization.
- Maintain an explicit function allowlist; the SDK rejects queueing unsafe
  functions unless the app declares them safe.
- Validate MIME type, size and local URI access before uploading a file.
- Do not put secrets in analytics, crash payloads, push payloads or logs.
  Push payloads should not contain sensitive business data; fetch details after
  authentication.
- Use app-generated installation IDs for device registration, never IMEI,
  serial numbers or hardware identifiers.
- Treat an `unknown-outcome` mutation as ambiguous and reconcile with the
  server before retrying.
- Configure retention/clear policies for cache and outbox. Clearing is an
  application decision tied to logout/account-switch policy.
- Choose SQLite encryption/backup policy for the platform. This SDK does not
  encrypt SQLite and platform backups may include the database.

## Known gaps and limitations

- A local 4D Server 21.2 instance was used for the protocol probe.
  iOS/Android device cookie persistence, TLS behavior, production deployment
  behavior and concurrent database locking were not verified end to end.
- The prototype-like Expo cookie capture may not work in Expo Go depending on
  platform cookie visibility. Use a development build or a native cookie
  implementation.
- The reference project uses disposable accounts, hashed test passwords and
  starter push/pull logic. It has no rate limiting, account lifecycle, durable
  change feed or production session design and must not be used as production
  authentication or sync code.
- The compatibility ledger distinguishes pure-client Node tests from the
  local 4D build probe. Rows outside that probe remain `provisional` or
  `unsupported`; device rows are not verified.

## Recommendations before production

1. Run the manual device checklist on physical iOS and Android devices with a
   development build.
2. Test against a named 4D Server version/build over HTTPS and update the
   ledger with reproducible evidence.
3. Perform an independent review of the authentication method, session cookie
   flags, CSRF/CORS configuration and server function exposure for the actual
   deployment.
4. Add platform-specific encrypted SQLite/backup policy and test logout/account
   switch on device.
5. Review generated function allowlists and ensure no dangerous class/entity
   function is callable from UI.
