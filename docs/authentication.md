# Authentication and sessions

The SDK supports four explicit auth modes. There is no implicit "sign in with
anything" endpoint and no assumption that a mobile auth service exists.

## Modes

### `force-login` (application method)

```ts
auth: { kind: "force-login", functionName: "authentify" }
```

Login performs exactly:

```
POST {baseUrl}{restPath}/$catalog/authentify
Content-Type: application/json

[{"username":"…","password":"…"}]            // optional second argument: context
```

The server method is expected to validate credentials and establish whatever
session mechanism the application uses. The response body is parsed for
optional `userId`, `username`, `privilege` and `expiresAt` fields. The session
becomes `authenticated` only after a successful response and, when the server
sets one, a cookie captured by the configured `CookieStore`.

### `directory` (4D directory)

```ts
auth: { kind: "directory" }
// optional overrides: usernameHeader, passwordHeader (defaults username-4D / password-4D)
```

Login performs exactly:

```
POST {baseUrl}{restPath}/$directory/login
username-4D: …
password-4D: …
```

The server's `Set-Cookie` headers are passed to the `CookieStore`, which must
persist and re-inject the opaque session cookie.

### `custom`

```ts
auth: {
  kind: "custom",
  async authenticate({ request, credentials, context }) {
    // perform the application's own verified handshake
    return { userId: "u1", username: "ada", privilege: "staff" };
  },
}
```

A custom authenticator owns its request/response contract. It is responsible
for establishing a server session (usually by setting a cookie through the
cookie store); the SDK records the returned identity. Forwarding arbitrary
context to custom auth requests requires opting fields in with
`forwardedContextFields`.

### `guest`

No login is attempted. This is useful for public catalogs and tests.

## Session states

`session.state()` returns a serializable `SessionState` with one of:

`unauthenticated`, `needs-authentication`, `authenticating`, `authenticated`,
`expired`, `signing-out`, `signed-out`, `guest`, `error`.

`session.subscribe` notifies listeners on transitions. `initialize()` / cold
start calls `restore()`:

- guest mode: immediately `guest`
- with a usable cookie (or custom restore result): validate and restore without
  opening a duplicate session
- without a usable cookie or on an authentication/session-expired validation
  result: `needs-authentication` and clear the cookie

Network/timeout failures during validation do not destroy a possibly valid
session; the client reports needs-authentication rather than claiming a
successful restore.

## 401 handling

- `notifyUnauthorized` marks the session expired.
- For an idempotent **GET**, if a `credentials` provider is configured, the
  client makes one single-flight re-authentication attempt and retries the GET
  once.
- For writes (POST/PUT/PATCH/DELETE), there is **no automatic retry**. A 401 is
  surfaced as a typed authentication/session error. A timeout or network
  failure after a write starts is `unknown-outcome`, which must not be blindly
  retried by the application.
- Concurrent 401s share the auth manager's in-flight re-authentication; they do
  not create one login per request.

The client-level credential provider is optional:

```ts
credentials: async () => ({ username, password }) // read from an OS keychain, not source
```

## Credentials and cookies

- Cookies are opaque secrets. The default HTTP client never logs them, and
  `FourDError` serialization redacts cookies, authorization headers, passwords,
  tokens and request bodies.
- The SDK does not persist passwords by default. `createSecureCredentialStore`
  (~`@4d/expo`) stores only keys the application explicitly writes, and logout
  clears the namespace/keys it knows about.
- `CookieStore` capability reporting (`persistent`, `readable`,
  `supportsMultipleDomains`) lets applications warn when the runtime cannot
  provide persistence (notably some Expo Go configurations).
- On platforms where native `fetch` owns the cookie jar and `Set-Cookie` is not
  readable, use a development build with a native cookie implementation or a
  custom `CookieStore`. Do not claim persistent cookie support in Expo Go until
  it is verified on device.

## Logout and account switch

`session.logout({ revokeServerSession })`:

1. optionally calls the configured server logout endpoint (directory logout or
   an application function) — failures are best-effort,
2. clears local session cookies and known stored credentials,
3. resets session identity and publishes `signed-out`.

Offline cache and outbox are scoped by application/server/user/tenant. Clearing
them is an application policy call: `OfflineCache.clearScope()` and the SQL
store's scope-clearing methods. The SDK never replays an old account's outbox
in a new scope: it skips mutations whose user/tenant does not match, and
account switching must be explicit.

## Server expectations

- Sessions need a verified cookie/session mechanism. Confirm on the target 4D
  build that `$directory/login` sets a cookie the client runtime stores.
- Failed logins must not establish an authenticated client state; the SDK only
  changes state after a successful server response.
- License-limit and server errors are surfaced as typed errors; there is no
  infinite retry loop.

## Verification status

Force-login, directory login, parallel login coalescing, cookie capture,
GET-only retry and logout behavior are covered by unit and fixture tests
(`tests/unit/auth.test.ts`, `tests/protocol/fixtures.test.ts`,
`tests/integration/fake-server.test.ts`). Real-cookie persistence on iOS and
Android is **not verified** in this environment and remains `provisional` in
the compatibility ledger.
