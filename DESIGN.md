# 4D React Native + Expo SDK
## Developer Implementation Specification

**Status:** Proposed implementation contract  
**Package family:** `@4d/*`  
**Primary package:** `@4d/mobile`  
**Repository:** `4d-expo` (proposed)  
**Language:** TypeScript  
**Runtime:** React Native with Expo; native iOS and Android  
**Protocol:** 4D REST / ORDA  
**Architecture:** framework-independent core + Expo runtime + React integration + optional offline/codegen packages

---

## 1. Purpose and product boundary

Build a reusable SDK that lets React Native and Expo developers create native mobile clients for existing 4D applications without reimplementing 4D protocol behavior, authentication, session lifecycle, context, data access, persistence, offline workflows, synchronization, media, and native integration.

This is not merely a thin REST wrapper. It is a client-side mobile application platform for 4D.

A developer should be able to:

1. Install the SDK.
2. Configure a 4D server URL and application identity.
3. Discover the server's exposed datastore schema.
4. Authenticate using the server's configured authentication model.
5. Access ORDA dataclasses, entities, selections, relationships, functions, and singleton functions.
6. Manage application context and user/session state.
7. Cache data locally and continue supported workflows offline.
8. Queue offline mutations and synchronize them safely.
9. Upload/download files and display protected images.
10. Use React hooks and providers without making React a dependency of the core.
11. Generate TypeScript models and typed repositories from a saved/live catalog.
12. Extend the SDK with server-side mobile services where standard REST does not provide a required Go Mobile behavior.

### 1.1 Explicit non-goals

- Reimplementing the 4D Server or ORDA engine.
- Replacing the 4D REST API with a new protocol.
- Assuming every 4D Go Mobile feature has a standard REST endpoint.
- Automatically generating arbitrary screens/forms from the catalog in v1.
- Silently merging conflicting offline edits.
- Retrying non-idempotent writes after an unknown network outcome.
- Storing passwords, session cookies, or tokens in AsyncStorage or ordinary SQLite tables.
- Depending on React, Expo Router, Zustand, TanStack Query, or a specific UI kit in the core package.
- Requiring C++, native C++ class interfaces, CMake, static linking, or JSONL. This is a TypeScript/React Native SDK; native modules are only justified for platform capabilities that cannot be delivered reliably by Expo modules or existing packages.

---

## 2. Source-derived decisions and evidence boundaries

The implementation should preserve the strongest architectural findings from the supplied studies:

- Framework-independent core.
- Explicit transport and cookie/session boundaries.
- Centralized URI construction.
- Typed ORDA DataClass API.
- Catalog-driven code generation.
- Secure credential storage through a replaceable adapter.
- SQLite read cache and a durable mutation outbox.
- Entity-set lifecycle separate from local offline storage.
- Optimistic concurrency through `__KEY` and `__STAMP`.
- No blind retry of POST operations with unknown outcomes.
- Shared protocol fixtures and a compatibility ledger with `provisional`, `verified`, and `divergent` states.
- Reference-server testing rather than relying exclusively on mocked responses.

The uploaded prototype is a useful sketch, not a normative implementation. In particular, its generic `signIn(credentials)` and `pullChanges()` are not sufficient contracts for all 4D server configurations. Its session cookie behavior, logout semantics, delta synchronization assumptions, and native image transport must be verified on real iOS and Android devices.

### 2.1 Important distinction: REST features versus Go Mobile features

The SDK has two capability sources:

**A. Standard 4D REST/ORDA capabilities**  
These include catalog discovery, dataclass access, query/filter/order/paging, entity CRUD, relationships, exposed class functions, singleton functions, entity sets, atomic operations, server information, file upload, and image/blob retrieval. Exact availability and syntax vary by 4D version and server configuration.

**B. Mobile application services**  
Some mobile application behaviors traditionally associated with 4D Go Mobile are application-level workflows, not generic REST endpoints. Examples include application-specific login/privilege selection, mobile context, push registration/delivery, sync tokens, deleted-record tracking, server-side action dispatch, device registration, and curated mobile data packages. These must be implemented using documented 4D REST endpoints where available, or an explicitly versioned exposed server-side mobile service contract. The SDK must not pretend they exist universally on every 4D server.

A server capability handshake determines which optional services are available. Core REST functionality must remain usable if no mobile service extension is installed.

---

## 3. Repository and package layout

Use a pnpm TypeScript monorepo. Publish packages independently, with a convenience meta-package.

```text
4d-expo/
├── apps/
│   ├── example-expo/
│   └── reference-server/              # disposable 4D test project + seed data
├── packages/
│   ├── core/                          # @4d/core
│   │   └── src/
│   │       ├── client/
│   │       ├── transport/
│   │       ├── uri/
│   │       ├── auth/
│   │       ├── session/
│   │       ├── context/
│   │       ├── catalog/
│   │       ├── datastore/
│   │       ├── dataclass/
│   │       ├── entity/
│   │       ├── selection/
│   │       ├── entity-set/
│   │       ├── functions/
│   │       ├── query/
│   │       ├── media/
│   │       ├── errors/
│   │       └── index.ts
│   ├── expo/                          # @4d/expo
│   │   └── src/
│   │       ├── transport/
│   │       ├── cookies/
│   │       ├── secure-store/
│   │       ├── file-system/
│   │       ├── network/
│   │       ├── lifecycle/
│   │       └── index.ts
│   ├── react/                         # @4d/react
│   │   └── src/
│   │       ├── provider/
│   │       ├── hooks/
│   │       ├── auth/
│   │       └── index.ts
│   ├── offline/                       # @4d/offline
│   │   └── src/
│   │       ├── database/
│   │       ├── cache/
│   │       ├── outbox/
│   │       ├── sync/
│   │       ├── conflict/
│   │       └── index.ts
│   ├── codegen/                       # @4d/codegen
│   │   └── src/
│   └── mobile/                        # @4d/mobile convenience exports
├── cli/
│   └── 4d/                            # `4d` CLI
├── contracts/
│   ├── json-schema/
│   ├── uri-vectors.json
│   ├── catalog/
│   ├── http/
│   └── mobile-service/
├── fixtures/
│   ├── catalog/
│   ├── responses/
│   ├── errors/
│   └── media/
├── tests/
│   ├── unit/
│   ├── protocol/
│   ├── integration/
│   └── device/
├── docs/
│   ├── architecture.md
│   ├── compatibility-ledger.md
│   ├── authentication.md
│   ├── offline-sync.md
│   ├── server-setup.md
│   └── migration.md
├── package.json
├── pnpm-workspace.yaml
├── tsconfig.base.json
└── README.md
```

### 3.1 Package dependency rules

```text
@4d/core       no React, Expo, SQLite, or native imports
@4d/expo       depends on @4d/core and Expo modules
@4d/react      depends on @4d/core; React is a peer dependency
@4d/offline    depends on @4d/core; storage driver injected
@4d/codegen    Node.js CLI/build-time only
@4d/mobile     convenience re-exports; no hidden runtime behavior
```

`@4d/offline` must define a storage-driver interface. The Expo SQLite driver belongs in `@4d/expo` or a separate `@4d/expo-sqlite` package. This keeps offline logic testable with an in-memory driver.

---

## 4. Runtime and configuration contracts

### 4.1 Public configuration

```ts
export type AuthMode =
  | { kind: "force-login"; functionName?: "authentify" }
  | { kind: "directory"; usernameHeader?: string; passwordHeader?: string }
  | { kind: "custom"; authenticate: CustomAuthenticator }
  | { kind: "guest" };

export interface FourDConfig {
  baseUrl: string;                     // origin or reverse-proxy base URL
  restPath?: string;                   // default "/rest"
  applicationId: string;               // stable local namespace, not a secret
  serverId?: string;                   // stable deployment identity; defaults to normalized base URL
  auth: AuthMode;
  transport: HttpTransport;
  cookieStore?: CookieStore;
  credentialStore?: CredentialStore;
  contextStore?: ContextStore;
  requestTimeoutMs?: number;           // default 30_000
  connectTimeoutMs?: number;           // default 15_000
  defaultPageSize?: number;             // default 50; never silently infer server default
  maxPageSize?: number;                 // default 500; client safety limit
  onSessionStateChange?: (state: SessionState) => void;
  onUnauthorized?: (error: FourDError) => void;
  logger?: Logger;
}
```

Validation rules:

- `baseUrl` must be HTTPS in production. HTTP is allowed only when an explicit development override is set.
- Strip trailing slash from `baseUrl` and normalize `restPath` to exactly one leading slash and no trailing slash.
- Reject URL paths containing `..`, encoded slash traversal, or an absolute URL passed as a resource path.
- Never accept arbitrary headers from user input that can override `Cookie`, `Host`, `Content-Length`, or SDK-managed authentication headers.
- `applicationId` scopes local database and secure-storage keys.
- Do not include credentials or cookies in logs, telemetry, crash reports, or error serialization.

### 4.2 Construction and startup

```ts
const fourD = createFourD({
  baseUrl: "https://4d.example.com",
  applicationId: "com.example.sales",
  auth: { kind: "force-login" },
  transport: expoTransport(),
  cookieStore: expoCookieStore(),
  credentialStore: expoCredentialStore(),
});

await fourD.initialize();
```

`initialize()` is idempotent. It restores non-secret context, attempts to restore an existing server session only if the transport can prove it has the associated cookie, and otherwise reports `needs-authentication`. It must not silently create another licensed 4D session on every cold start.

---

## 5. HTTP, URI, and error contracts

### 5.1 Transport interface

```ts
export type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";

export interface HttpRequest {
  method: HttpMethod;
  url: string;
  headers: Readonly<Record<string, string>>;
  body?: string | Uint8Array | ArrayBuffer | FormData;
  timeoutMs: number;
  signal?: AbortSignal;
  responseType?: "json" | "text" | "bytes";
  credentials?: "include" | "omit";
}

export interface HttpResponse<T = unknown> {
  status: number;
  headers: Readonly<Record<string, string>>;
  data: T;
  url: string;
}

export interface HttpTransport {
  send<T = unknown>(request: HttpRequest): Promise<HttpResponse<T>>;
  dispose?(): Promise<void>;
}
```

Transport requirements:

- Preserve cookies using a platform-verified mechanism.
- Expose `Set-Cookie` to the cookie adapter only when the native transport permits it.
- Never manually set a `Cookie` header when the native cookie jar owns the session.
- Support cancellation and bounded timeouts.
- Distinguish network failure, timeout, TLS failure, HTTP failure, invalid JSON, and aborted request.
- Support binary upload/download without base64 expansion.
- Serialize concurrent requests through the same session without racing cookie updates.

### 5.2 Cookie adapter

```ts
export interface CookieStore {
  getForUrl(url: string): Promise<string | undefined>;
  setFromResponse(url: string, setCookieHeaders: readonly string[]): Promise<void>;
  clearForUrl(url: string): Promise<void>;
  hasSession(url: string): Promise<boolean>;
  getCapabilities(): Promise<{
    persistent: boolean;
    readable: boolean;
    supportsMultipleDomains: boolean;
  }>;
}
```

Default Expo implementation must be tested on physical iOS and Android devices and on supported Expo SDK versions. If the default `fetch` cookie behavior cannot meet persistence requirements, provide a development-build native cookie implementation. Expo Go must not be advertised as supporting capabilities that require a custom native module.

### 5.3 URI builder

All REST URLs must be generated by one tested `RestUriBuilder`.

```ts
export interface QueryParams {
  [name: string]: string | number | boolean | readonly string[] | undefined;
}

export class RestUriBuilder {
  constructor(baseUrl: string, restPath?: string);

  catalog(): string;                         // /$catalog
  catalogAll(): string;                      // /$catalog/$all
  catalogDataClass(name: string): string;     // /$catalog/{name}
  dataClass(name: string): string;            // /{name}
  entity(name: string, key: string | number): string;
  attribute(name: string, key: string | number, attribute: string): string;
  entitySet(name: string, id: string): string;
  singleton(name: string): string;            // /$singleton/{name}
  upload(): string;                          // /$upload
  withQuery(path: string, params: QueryParams): string;
}
```

Encoding rules:

- Encode each path segment independently; never encode the complete URI as one string.
- Preserve 4D's `$` parameter names.
- Preserve case of dataclass, attribute, and function names.
- Query values are encoded exactly once.
- Array-valued query parameters are emitted only where the relevant endpoint explicitly supports repeated values.
- Query builder output is not allowed to inject raw `&`, `#`, or path separators through a value.
- Maintain golden `uri-vectors.json` shared with the Flutter implementation.

### 5.4 Error model

```ts
export type FourDErrorKind =
  | "network"
  | "timeout"
  | "aborted"
  | "tls"
  | "http"
  | "authentication"
  | "authorization"
  | "session-expired"
  | "license-limit"
  | "not-found"
  | "validation"
  | "conflict"
  | "protocol"
  | "serialization"
  | "unsupported"
  | "unknown-outcome";

export interface FourDErrorDetails {
  status?: number;
  serverCode?: string | number;
  serverMessage?: string;
  raw?: unknown;
  requestId?: string;
  retryable: boolean;
  operation?: string;
}

export class FourDError extends Error {
  readonly kind: FourDErrorKind;
  readonly details: FourDErrorDetails;
  readonly cause?: unknown;
}
```

Error normalization rules:

- Parse 4D `__ERROR` and `__STATUS` structures without assuming one fixed response envelope.
- Preserve raw server data for diagnostics, but redact secrets.
- HTTP 401 maps to authentication/session-expired only after considering response body and configured auth mode.
- HTTP 402 is surfaced as a possible license/session limit, not automatically assumed to mean one thing across all versions.
- HTTP 404 may mean missing entity, inaccessible dataclass, invalid route, or expired entity set; include operation context.
- A stale `__STAMP` maps to `conflict` when confirmed by server response.
- A timeout after a write maps to `unknown-outcome`, not a normal retryable network error.

---

## 6. Authentication and session lifecycle

### 6.1 Supported authentication modes

**Force-login mode (recommended for modern 4D projects):**

- Guest session may perform descriptive REST calls.
- SDK invokes the exposed datastore `authentify()` function through `POST /rest/$catalog/authentify`.
- Credentials and any required context are passed as the function argument array in the POST body.
- Server function validates identity and calls `Session.setPrivileges()`.
- All subsequent requests reuse the same server session cookie.

**Directory login mode (legacy/compatibility):**

- `POST /rest/$directory/login`.
- `username-4D`, `password-4D`, and optional `session-4D-length` are request headers.
- Require HTTPS. Password is transmitted in the login request as documented by 4D.
- Store no password by default.
- `hashed-password-4D` may be supported only for server versions/configurations whose documentation explicitly supports it.

**Custom mode:**

- User supplies an authenticator implementation with explicit request/response contracts.
- SDK does not infer custom authentication from arbitrary endpoint names.

**Guest mode:**

- Allows only server-permitted descriptive operations until privileges are granted.

### 6.2 Authentication interface

```ts
export type SessionStatus =
  | "uninitialized"
  | "guest"
  | "authenticating"
  | "authenticated"
  | "expired"
  | "signing-out"
  | "signed-out"
  | "needs-authentication";

export interface SessionState {
  status: SessionStatus;
  serverId: string;
  userId?: string;
  username?: string;
  privilege?: string;
  authenticatedAt?: string;
  expiresAt?: string;
  lastValidatedAt?: string;
}

export interface LoginCredentials {
  username?: string;
  password?: string;
  [key: string]: unknown;
}

export interface AuthManager {
  state(): SessionState;
  subscribe(listener: (state: SessionState) => void): () => void;
  login(credentials: LoginCredentials, context?: Record<string, unknown>): Promise<SessionState>;
  restore(): Promise<SessionState>;
  validate(): Promise<SessionState>;
  logout(options?: { revokeServerSession?: boolean }): Promise<void>;
}
```

### 6.3 Session state machine

```text
uninitialized
    |
    v
restore() ---------------------> needs-authentication
    |                                  |
    v                                  v
guest --------------------------> authenticating
                                       |
                              success  |  failure
                                 v     |     v
                           authenticated  guest/needs-authentication
                                 |
                         401/session invalid
                                 v
                              expired
                                 |
                         explicit re-login
                                 v
                           authenticating
```

Rules:

- Single-flight authentication: concurrent login attempts share one in-flight operation.
- Single-flight session validation: concurrent requests must not trigger multiple session probes.
- A session cookie is opaque unless the transport explicitly supports reading it. Never fabricate a cookie value or persist a boolean such as `session_active=true` as proof of authentication.
- Persist only safe session metadata and credentials explicitly opted into by the application.
- Do not store the user's password by default.
- Do not automatically call login again after every 401.
- At most one automatic re-authentication attempt is permitted for an idempotent GET, and only when the application supplied a safe credential provider and the auth mode supports it.
- Never automatically retry a POST, PUT, PATCH, DELETE, class function, upload, or mutation after an ambiguous failure.
- Logout must clear local session state and cookies. A server logout request is sent only if the server exposes a verified logout endpoint/function. Standard REST logout semantics must not be assumed.

### 6.4 Credentials and secure storage

```ts
export interface CredentialStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  clearNamespace(namespace: string): Promise<void>;
}
```

Expo implementation uses `expo-secure-store` for secrets. SQLite stores non-secret app data only. A credential provider callback is preferred over persisting passwords.

---

## 7. Application context management

Context is a first-class subsystem, not an untyped global object.

### 7.1 Context model

```ts
export interface FourDAppContext {
  applicationId: string;
  serverId: string;
  datastoreId?: string;
  userId?: string;
  username?: string;
  language?: string;
  locale?: string;
  timezone?: string;
  privilege?: string;
  roles?: readonly string[];
  tenantId?: string;
  deviceId?: string;
  installationId?: string;
  appVersion?: string;
  platform?: "ios" | "android" | "web";
  metadata: Readonly<Record<string, unknown>>;
}

export interface ContextStore {
  load(namespace: string): Promise<FourDAppContext | null>;
  save(namespace: string, context: FourDAppContext): Promise<void>;
  clear(namespace: string): Promise<void>;
}

export interface ContextManager {
  current(): FourDAppContext;
  update(patch: Partial<FourDAppContext>): Promise<FourDAppContext>;
  setUser(user: { id: string; username?: string; privilege?: string }): Promise<void>;
  clearUser(): Promise<void>;
  setTenant(tenantId?: string): Promise<void>;
  setLocale(locale: string, timezone?: string): Promise<void>;
  subscribe(listener: (context: FourDAppContext) => void): () => void;
}
```

Context rules:

- Server identity, app identity, and user identity must scope cache keys.
- On account switch, invalidate user-scoped caches and stop old-user outbox replay.
- Tenant switching is a hard isolation boundary.
- Context fields sent to the server must be explicitly configured; never attach every local metadata field to every request.
- Device identifiers must be installation-scoped, not hardware serial identifiers.
- Server privilege is authoritative. Client context is never an authorization mechanism.
- If the server needs additional context during login, pass it through the configured authentication function's documented argument contract.

---

## 8. Catalog, datastore, and code generation

### 8.1 Catalog APIs

```ts
export interface CatalogClient {
  get(): Promise<FourDCatalog>;
  getAll(): Promise<FourDCatalogAll>;
  getDataClass(name: string): Promise<FourDDataClassMetadata>;
  refresh(options?: { force?: boolean }): Promise<FourDCatalog>;
}
```

REST routes:

- `GET /rest/$catalog`
- `GET /rest/$catalog/$all`
- `GET /rest/$catalog/{dataClass}`

Catalog metadata must preserve the server response, including dataclass names, URIs, attributes, primary key, attribute kinds/types, identifying flags, relation paths, methods, singleton information, `readOnly`, and exposed/HTTP flags when present.

Catalog cache is keyed by `serverId + datastoreId + catalog version/hash`. Do not assume catalog responses are identical between 4D versions.

### 8.2 Type mapping

| 4D metadata type | Generated TypeScript representation |
|---|---|
| text/string | `string` |
| boolean | `boolean` |
| integer/longint | `number` |
| long64 | `string` by default; opt-in `bigint` only with explicit serialization policy |
| real/number | `number` |
| date | ISO date string; optional conversion helper |
| time/duration | documented string/number representation per fixture |
| object | `unknown` unless schema override supplied |
| collection | `unknown[]` unless schema override supplied |
| image | deferred media descriptor |
| blob | deferred binary descriptor |
| relatedEntity | entity reference or expanded entity union |
| relatedEntities | selection/reference descriptor |

Dates must not be automatically parsed into JS `Date` because timezone conversion can change semantics. Long64 must not silently lose precision.

### 8.3 Codegen CLI contract

Executable: `4d`

```text
4d catalog pull
  --url <base-url>
  [--rest-path /rest]
  [--auth-config <file>]
  [--out <file>]
  [--format json]
  [--all]
  [--timeout-ms <integer>]

4d codegen
  --catalog <catalog.json>
  --out-dir <directory>
  [--name <identifier>]
  [--style interface|type]
  [--long64 string|bigint]
  [--date string|date]
  [--unknown unknown|any]
  [--relations deferred|expanded-union]
  [--strict]
  [--clean]

4d doctor
  --url <base-url>
  [--rest-path /rest]
  [--auth-mode force-login|directory|guest]
  [--json]

4d fixtures validate
  --dir <directory>
  [--schema-version <semver>]

4d compat report
  --ledger <compatibility-ledger.json>
  [--format markdown|json]
  [--out <file>]
```

CLI exit codes:

| Code | Meaning |
|---:|---|
| 0 | Success |
| 1 | General failure |
| 2 | Invalid arguments/configuration |
| 3 | Network/TLS failure |
| 4 | Authentication/authorization failure |
| 5 | Invalid server response or unsupported protocol |
| 6 | Catalog/schema validation failure |
| 7 | Output filesystem failure |
| 8 | Compatibility check failure |

CLI requirements:

- Node.js 20 LTS or newer.
- Never print passwords, cookies, tokens, or Authorization headers.
- Read secrets from environment variables or an explicitly permission-restricted auth file; never accept secrets as command-line values.
- `--auth-config` supports a JSON file containing only environment-variable references, never literal secrets in committed files.
- `catalog pull` writes raw catalog JSON without lossy normalization.
- Codegen is deterministic: same catalog + same options => byte-identical output.
- `--clean` may delete only files previously generated and listed in a generated-file manifest.
- `doctor` reports endpoint reachability, catalog access, authentication mode hints, cookie transport capability, and supported server features without printing session identifiers.

---

## 9. ORDA data API

### 9.1 Core types

```ts
export type FourDKey = string | number;

export interface FourDEntityMeta {
  __KEY: string;
  __STAMP: number;
  __TIMESTAMP?: string;
  __ENTITYMODEL?: string;
  __URI?: string;
  __STATUS?: unknown;
}

export type Entity<T extends object> = T & FourDEntityMeta;

export interface DeferredReference {
  __deferred: {
    uri: string;
    image?: boolean;
  };
}

export interface Selection<T> {
  entities: Entity<T>[];
  count: number;
  first: number;
  sent: number;
  entityModel?: string;
  globalStamp?: number;
  entitySetId?: string;
  raw: unknown;
}
```

Do not coerce deferred relationships into loaded data. Preserve server metadata and the original response.

### 9.2 Query contract

```ts
export interface QueryOptions {
  filter?: string;
  params?: readonly unknown[];
  orderBy?: string;
  attributes?: readonly string[];
  expand?: readonly string[];
  top?: number;
  skip?: number;
  timeoutSeconds?: number;
  asArray?: boolean;
  includeRaw?: boolean;
  signal?: AbortSignal;
}

export interface QueryBuilder<T> {
  filter(expression: string, ...params: unknown[]): this;
  orderBy(expression: string): this;
  select(...attributes: string[]): this;
  expand(...relations: string[]): this;
  limit(top: number): this;
  offset(skip: number): this;
  timeout(seconds: number): this;
  execute(): Promise<Selection<T>>;
  first(): Promise<Entity<T> | null>;
}
```

Supported REST query parameters, gated by server-version compatibility:

- `$filter`
- `$orderby`
- `$attributes`
- `$expand`
- `$top` / `$limit`
- `$skip`
- `$timeout`
- `$asArray`
- `$compute`
- `$distinct`
- `$queryplan`
- `$querypath`
- `$method=entityset`

The SDK must not invent a universal parameter grammar. The query builder serializes only the documented syntax and escapes literals exactly once. Raw filter strings remain available for advanced ORDA expressions. Parameter placeholders are supported only where the selected 4D endpoint/function contract supports them.

### 9.3 DataClass API

```ts
export interface DataClass<T extends object> {
  readonly name: string;

  query(options?: QueryOptions): Promise<Selection<T>>;
  queryBuilder(): QueryBuilder<T>;
  get(key: FourDKey, options?: Pick<QueryOptions, "attributes" | "expand" | "signal">): Promise<Entity<T>>;
  create(values: Partial<T>, options?: MutationOptions): Promise<Entity<T>>;
  update(entity: Pick<Entity<T>, "__KEY" | "__STAMP">, changes: Partial<T>, options?: MutationOptions): Promise<Entity<T>>;
  saveMany(rows: readonly (Partial<T> & Partial<Pick<Entity<T>, "__KEY" | "__STAMP">>)[], options?: MutationOptions & { atomic?: boolean }): Promise<Entity<T>>;
  delete(key: FourDKey, options?: MutationOptions): Promise<void>;
  deleteWhere(filter: string, options?: MutationOptions): Promise<void>;
  call<R = unknown>(functionName: string, ...args: unknown[]): Promise<R>;
  callOn<R = unknown>(key: FourDKey, functionName: string, ...args: unknown[]): Promise<R>;
  openEntitySet(options?: QueryOptions): Promise<EntitySet<T>>;
}
```

Mutation rules:

- Create: POST `/{DataClass}?$method=update`, body contains attributes but no `__KEY`/`__STAMP`.
- Update: POST `/{DataClass}?$method=update`, body includes exact `__KEY`, exact current `__STAMP`, and changed attributes.
- SDK refuses update if `__KEY` or `__STAMP` is absent.
- Delete: POST `/{DataClass}({key})?$method=delete` or a verified selection-delete route.
- Batch update: body is an array; `atomic=true` only when explicitly requested and supported.
- Server response is the authoritative entity after triggers and calculated values.
- Do not claim a create is idempotent unless the server contract supplies a deduplication key.

### 9.4 Class functions and singleton functions

```ts
export interface FunctionInvoker {
  dataClass<R = unknown>(dataClass: string, functionName: string, args?: readonly unknown[]): Promise<R>;
  entity<R = unknown>(dataClass: string, key: FourDKey, functionName: string, args?: readonly unknown[]): Promise<R>;
  datastore<R = unknown>(functionName: string, args?: readonly unknown[]): Promise<R>;
  singleton<R = unknown>(singletonName: string, functionName: string, args?: readonly unknown[]): Promise<R>;
}
```

Function calls use POST. Arguments are encoded as the documented JSON argument array. Datastore class functions use the `$catalog/{functionName}` route where applicable; dataclass and entity functions use their respective ORDA routes; singleton functions use the documented singleton route. Only exposed functions can be called through REST. Catalog metadata does not necessarily provide function parameter types, so codegen must generate `unknown[]` unless a user-supplied schema supplements it.

### 9.5 Entity sets

```ts
export interface EntitySet<T> {
  readonly id: string;
  readonly dataClass: string;
  page(options?: { top?: number; skip?: number; attributes?: string[] }): Promise<Selection<T>>;
  refresh(): Promise<void>;
  release(): Promise<void>;
}
```

Entity sets are opt-in server-side selection caches created with `$method=entityset`, accessed via `$entityset/{id}`, and released using the documented release route. Expiration is expected. A saved filter/order may allow recreation only where server behavior supports it. Entity sets are not offline persistence.

### 9.6 Transactions

Expose atomic batch writes only where 4D supports `$atomic` / `$atOnce` for the selected operation and server version.

```ts
interface MutationOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  idempotency?: { key: string }; // application/server extension only; not standard 4D REST
}

interface TransactionOptions {
  atomic: true;
}
```

The SDK must not imply a multi-request transaction. `$atomic` applies to the relevant single REST operation, not an arbitrary series of client requests.

---

## 10. Media, files, and attachments

### 10.1 Upload contract

```ts
export interface UploadOptions {
  kind: "image" | "binary";
  mimeType: string;
  fileName?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface UploadedFile {
  id: string;
  raw: unknown;
}

interface MediaClient {
  upload(source: FileSource, options: UploadOptions): Promise<UploadedFile>;
  imageUri(deferred: DeferredReference, options?: { format?: string; version?: number }): string;
  download(uri: string, options?: { signal?: AbortSignal }): Promise<Uint8Array>;
}
```

Standard upload flow:

- Image: POST `/rest/$upload?$rawPict=true`.
- Other binary: POST `/rest/$upload?$binary=true`.
- Body is binary file content, not JSON/base64.
- Server returns an upload ID.
- Client assigns `{ "ID": "<upload-id>" }` to the target attribute through `$method=update`.
- The entity update must include `__KEY` and `__STAMP` when updating an existing entity.

### 10.2 Image and blob reads

- Preserve `__deferred.uri`.
- Support `$imageformat`, `$version`, and `$expand` only in the documented forms.
- Provide an authenticated image source component/helper because React Native `<Image>` may not share the SDK's authenticated fetch cookie jar.
- Preferred implementation: download through SDK transport into a managed cache file, then pass a local URI to `<Image>`.
- Cache key includes server ID, entity key, attribute, and version/`__STAMP`.
- Never append a fabricated version parameter. Use server-provided deferred URI and documented version metadata.
- Support cache eviction and secure deletion on logout/account switch.

### 10.3 Expo file source

Provide adapters for Expo DocumentPicker, ImagePicker, and FileSystem, but keep those imports out of `@4d/core`. Handle iOS URI schemes and Android content URIs without assuming a normal filesystem path.

---

## 11. Offline architecture

Offline is a supported mode with explicit capability boundaries, not a claim that every REST operation works offline.

### 11.1 Offline packages

- Read cache: last successful query/entity results.
- Mutation outbox: durable intended writes.
- Sync engine: upload pending mutations in deterministic order.
- Conflict manager: stale stamp handling and user resolution.
- Attachment queue: deferred file upload with references.
- Sync status: observable progress and error states.

### 11.2 Storage interfaces

```ts
export interface OfflineStore {
  initialize(): Promise<void>;
  transaction<T>(fn: (tx: OfflineTransaction) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface OfflineTransaction {
  getEntity(serverId: string, dataClass: string, key: string): Promise<unknown | null>;
  putEntity(record: CachedEntity): Promise<void>;
  deleteEntity(serverId: string, dataClass: string, key: string): Promise<void>;
  putQuery(record: CachedQuery): Promise<void>;
  getQuery(cacheKey: string): Promise<CachedQuery | null>;
  enqueue(mutation: OutboxMutation): Promise<void>;
  nextPending(limit: number): Promise<OutboxMutation[]>;
  updateMutation(id: string, patch: Partial<OutboxMutation>): Promise<void>;
}
```

### 11.3 SQLite schema

All tables include `application_id` and `server_id` scope. User-specific rows additionally include `user_id` and optional `tenant_id`.

```sql
CREATE TABLE cached_entities (
  application_id TEXT NOT NULL,
  server_id TEXT NOT NULL,
  user_id TEXT,
  tenant_id TEXT,
  data_class TEXT NOT NULL,
  entity_key TEXT NOT NULL,
  stamp INTEGER,
  payload_json TEXT NOT NULL,
  fetched_at TEXT NOT NULL,
  PRIMARY KEY (application_id, server_id, user_id, tenant_id, data_class, entity_key)
);

CREATE TABLE cached_queries (
  cache_key TEXT PRIMARY KEY,
  application_id TEXT NOT NULL,
  server_id TEXT NOT NULL,
  user_id TEXT,
  tenant_id TEXT,
  data_class TEXT NOT NULL,
  query_json TEXT NOT NULL,
  result_keys_json TEXT NOT NULL,
  response_meta_json TEXT,
  fetched_at TEXT NOT NULL,
  expires_at TEXT
);

CREATE TABLE mutation_outbox (
  mutation_id TEXT PRIMARY KEY,
  application_id TEXT NOT NULL,
  server_id TEXT NOT NULL,
  user_id TEXT,
  tenant_id TEXT,
  sequence_no INTEGER NOT NULL,
  operation TEXT NOT NULL,
  data_class TEXT NOT NULL,
  entity_key TEXT,
  base_stamp INTEGER,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_error_json TEXT,
  UNIQUE(application_id, server_id, sequence_no)
);

CREATE TABLE sync_cursors (
  application_id TEXT NOT NULL,
  server_id TEXT NOT NULL,
  user_id TEXT,
  tenant_id TEXT,
  channel TEXT NOT NULL,
  cursor_json TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (application_id, server_id, user_id, tenant_id, channel)
);

CREATE TABLE pending_attachments (
  attachment_id TEXT PRIMARY KEY,
  mutation_id TEXT NOT NULL,
  local_uri TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_name TEXT,
  status TEXT NOT NULL,
  uploaded_id TEXT,
  created_at TEXT NOT NULL
);
```

SQLite implementation must enable foreign keys, use transactions for outbox enqueue/update, and apply migrations with a schema version table. Do not use a nullable composite primary key as the only uniqueness mechanism in a way that causes SQLite NULL uniqueness ambiguity; production migration should normalize anonymous scope values to non-null sentinel strings or use a surrogate row ID plus unique expression/index strategy.

### 11.4 Outbox mutation schema

```ts
export type OutboxOperation = "create" | "update" | "delete" | "class-function";

export type OutboxStatus =
  | "pending"
  | "running"
  | "retryable-error"
  | "conflict"
  | "unknown-outcome"
  | "blocked"
  | "completed"
  | "cancelled";

export interface OutboxMutation {
  mutationId: string;                 // UUID generated on device
  sequence: number;                   // monotonic within app/server/user scope
  applicationId: string;
  serverId: string;
  userId?: string;
  tenantId?: string;
  operation: OutboxOperation;
  dataClass: string;
  entityKey?: string;
  baseStamp?: number;
  functionName?: string;
  args?: unknown[];
  payload: Record<string, unknown>;
  status: OutboxStatus;
  attemptCount: number;
  createdAt: string;
  updatedAt: string;
  lastError?: SerializedFourDError;
}
```

### 11.5 Synchronization policy

- Replay in sequence order per user/tenant scope.
- Do not replay mutations from a previous user after account switch.
- Updates require the base `__STAMP`.
- Stale stamp becomes `conflict`; fetch current server entity and retain local draft.
- No automatic field merge by default.
- Network failures before request dispatch may be retried with bounded exponential backoff.
- A timeout or connection loss after dispatch of a non-idempotent write becomes `unknown-outcome`.
- `unknown-outcome` is not replayed automatically. It requires a server deduplication extension or explicit reconciliation.
- Recommended server extension: accept a client mutation UUID and persist a deduplication record transactionally before returning a result.
- Offline creates must use a server-side deduplicating exposed function or remain blocked/unknown after ambiguous outcomes.
- Arbitrary class functions are not offline-queueable unless explicitly declared queue-safe in app metadata.
- Delete operations are not replayed blindly if the target entity has changed since enqueue.
- Pending mutations must be editable/cancellable where semantics permit.
- Read cache is distinct from server entity sets.

### 11.6 Delta synchronization

Do not assume `$GlobalStamp` alone is a complete change feed or that deleted rows can be reconstructed from ordinary dataclass queries. Implement delta sync only when the server provides a verified contract, for example:
- a documented 4D endpoint that returns changed entities and deletions, or
- an exposed mobile sync function returning a cursor, changed rows, tombstones, and schema version.

The existing prototype's `pullChanges()` based on `__GlobalStamp` and `__PrimaryKey` is provisional until verified against a real 4D server and actual deletion tracking. Make the sync provider pluggable:

```ts
export interface SyncProvider {
  pull(input: { cursor?: unknown; context: FourDAppContext }): Promise<SyncBatch>;
  push(mutations: readonly OutboxMutation[], context: FourDAppContext): Promise<PushBatchResult>;
}

export interface SyncBatch {
  cursor: unknown;
  changes: Array<{ dataClass: string; key: string; stamp?: number; entity: unknown }>;
  tombstones: Array<{ dataClass: string; key: string }>;
  hasMore: boolean;
}
```

---

## 12. Go Mobile parity and extended mobile services

The SDK should offer a feature matrix, not claim universal feature parity based on generic REST alone.

| Mobile capability | SDK subsystem | Standard REST or extension |
|---|---|---|
| Login/authentication | Auth manager | REST force-login or directory login |
| User privileges | Session/context | Server `authentify()` + `Session.setPrivileges()` |
| Datastore discovery | Catalog | Standard REST |
| Data browsing | DataClass/query | Standard REST |
| Search/filter/sort | Query builder | Standard REST |
| Record detail | Entity API | Standard REST |
| Relationships | Expand/deferred references | Standard REST |
| Create/update/delete | Mutation API | Standard REST |
| Server actions | Function invoker | Exposed ORDA functions |
| Shared singleton actions | Function invoker | Standard REST where exposed |
| Entity selections/paging | Selection/entity-set | Standard REST |
| Atomic batch writes | Mutation API | Standard REST where supported |
| Picture/blob upload | Media | Standard REST `$upload` |
| Protected image display | Media cache component | Standard REST + native transport |
| Offline browsing | SQLite cache | SDK local feature |
| Offline edits | Outbox | SDK + verified server sync contract |
| Conflict resolution | Conflict manager | SDK + `__STAMP` |
| Application context | Context manager | SDK + optional server extension |
| Device registration | Device service | Mobile service extension |
| Push token registration | Push service | Mobile service extension / provider integration |
| Push notifications | Push adapter | APNs/FCM + 4D server-side sender |
| Mobile menu/configuration | App configuration service | Optional server extension |
| Curated mobile data scope | Sync provider | Optional server extension |
| Tombstones/deleted rows | Sync provider | Optional server extension |
| Geolocation capture | Expo integration | Native device capability + app/server policy |
| Camera/photo/document picker | Expo integration | Native device capability |
| Barcode/QR scanning | Expo integration | Expo/native module |
| Background sync | Sync scheduler | Expo background task constraints |
| Deep links | React Native integration | Expo Linking |
| Biometric unlock | Secure-store integration | Optional native capability; not server auth |
| App version/config flags | Context/config | SDK + optional server extension |

### 12.1 Mobile service extension contract

Where a Go Mobile behavior is not a standard REST feature, define a versioned server extension rather than inventing an undocumented route.

Recommended datastore class functions (names are configurable, versioned in server metadata):

```text
mobileCapabilities()
mobileAuthenticate(credentials, deviceContext)
mobileGetBootstrap(context)
mobileRegisterDevice(device)
mobileUnregisterDevice(deviceId)
mobilePullChanges(cursor, scope)
mobilePushChanges(mutations)
mobileResolveMutation(mutationId)
mobileGetAppConfiguration(appVersion, platform)
mobileRegisterPushToken(provider, token, deviceId)
```

The extension is optional. `mobileCapabilities()` returns supported functions, extension version, sync model, feature flags, and server build metadata. The client must not call a function unless it is advertised and exposed.

Example capabilities response:

```json
{
  "extension": "com.4d.mobile",
  "version": "1.0.0",
  "serverVersion": "verified-by-server",
  "features": {
    "context": true,
    "bootstrap": true,
    "deltaSync": true,
    "tombstones": true,
    "mutationDeduplication": true,
    "deviceRegistration": true,
    "pushRegistration": true
  },
  "functions": {
    "authenticate": "mobileAuthenticate",
    "bootstrap": "mobileGetBootstrap",
    "pull": "mobilePullChanges",
    "push": "mobilePushChanges"
  }
}
```

All extension function contracts must be published with the 4D server component and tested against the reference project. The SDK must treat absent capabilities as unsupported, not as errors.

---

## 13. React integration API

`@4d/react` is optional and provides a provider plus hooks. It must not introduce a mandatory query/cache dependency.

```tsx
import { FourDProvider, useFourD, useFourDSession, useFourDQuery } from "@4d/react";

<FourDProvider client={fourD}>
  <App />
</FourDProvider>
```

Required hooks:

```ts
useFourD(): FourDClient;
useFourDSession(): {
  state: SessionState;
  login(credentials: LoginCredentials): Promise<void>;
  logout(): Promise<void>;
};
useFourDContext(): {
  context: FourDAppContext;
  update(patch: Partial<FourDAppContext>): Promise<void>;
};
useFourDQuery<T>(dataClass: string, options: QueryOptions & {
  enabled?: boolean;
  cachePolicy?: "network-only" | "cache-first" | "stale-while-revalidate" | "offline-only";
}): QueryHookResult<Selection<T>>;
useFourDMutation<TInput, TOutput>(operation: MutationOperation<TInput, TOutput>): MutationHookResult<TInput, TOutput>;
useFourDSync(): SyncState & { sync(): Promise<SyncReport> };
```

Rules:

- Hooks subscribe/unsubscribe correctly and do not create a new client per render.
- Hook query keys include server, application, user, tenant, dataclass, filter, order, attributes, expansion, and pagination.
- Do not silently cache privileged data across account switches.
- Optional TanStack Query adapter may be supplied separately; core React hooks should have a minimal internal implementation or be explicitly documented as thin adapters.

---

## 14. CLI, JSON schemas, and fixtures

This SDK has a developer CLI, but it does not require a runtime JSONL protocol. Runtime requests and responses are JSON over HTTP. JSONL is acceptable only as a fixture/recording format for test tooling, not as a public mobile SDK contract.

### 14.1 CLI command contract

```text
4d catalog pull --url URL [--rest-path PATH] [--all] --out FILE
4d codegen --catalog FILE --out-dir DIR [OPTIONS]
4d doctor --url URL [--rest-path PATH] [--auth-mode MODE] [--json]
4d fixtures validate --dir DIR
4d compat report --ledger FILE [--format markdown|json] [--out FILE]
```

Global flags:

```text
--help
--version
--verbose
--quiet
--no-color
--timeout-ms INTEGER
```

No password/token CLI flags. Secrets are provided by environment variables or a local ignored config file referenced by `--auth-config`.

### 14.2 Catalog fixture schema

`contracts/json-schema/catalog-fixture.schema.json`:

```json
{
  "$schema": "https://json-schema.org/draft/2020-12/schema",
  "$id": "https://4d.example/schemas/catalog-fixture-1.0.0.json",
  "title": "4D Catalog Fixture",
  "type": "object",
  "required": ["schemaVersion", "capturedAt", "server", "catalog"],
  "properties": {
    "schemaVersion": { "const": "1.0.0" },
    "capturedAt": { "type": "string", "format": "date-time" },
    "server": {
      "type": "object",
      "required": ["baseUrl", "restPath"],
      "properties": {
        "baseUrl": { "type": "string", "format": "uri" },
        "restPath": { "type": "string", "default": "/rest" },
        "version": { "type": ["string", "null"] },
        "build": { "type": ["string", "null"] }
      },
      "additionalProperties": true
    },
    "catalog": { "type": "object" },
    "catalogHash": { "type": ["string", "null"] }
  },
  "additionalProperties": false
}
```

`catalog` intentionally preserves the raw server object; normalization is stored separately in generated artifacts so unknown future server properties are not discarded.

### 14.3 HTTP fixture JSONL schema

Each line is one independent fixture record:

```json
{
  "schemaVersion": "1.0.0",
  "id": "catalog-all-basic",
  "request": {
    "method": "GET",
    "path": "/rest/$catalog/$all",
    "query": {},
    "headers": { "accept": "application/json" },
    "body": null
  },
  "response": {
    "status": 200,
    "headers": { "content-type": "application/json" },
    "bodyFile": "responses/catalog-all-basic.json"
  },
  "assertions": {
    "redactHeaders": ["cookie", "set-cookie", "authorization"],
    "matchQueryOrder": false
  },
  "compatibility": {
    "min4DVersion": null,
    "max4DVersion": null,
    "status": "provisional"
  }
}
```

Rules:

- One JSON object per line; UTF-8; newline-delimited.
- No secrets, cookies, personal data, or production data.
- Binary bodies are stored as separate fixture files with SHA-256 hashes.
- `bodyFile` is relative to the fixture file.
- URI matching normalizes query parameter order unless a specific endpoint requires ordering.
- Fixture schema version is independent from SDK semver.

### 14.4 Compatibility ledger schema

```json
{
  "schemaVersion": "1.0.0",
  "features": [
    {
      "id": "auth.force-login",
      "status": "provisional",
      "testedVersions": [],
      "platforms": ["ios", "android"],
      "evidence": [],
      "notes": "Requires reference-server and device verification."
    }
  ]
}
```

Allowed status: `provisional`, `verified`, `divergent`, `unsupported`.

A feature can be marked `verified` only when the test record identifies server version/build, platform, transport, and reproducible fixture or device test.

---

## 15. Server-side reference project

Provide a disposable 4D project for repeatable integration tests.

Required sample dataclasses:

- `Users`
- `Employees`
- `Departments`
- `Tasks`
- `Attachments`
- `MobileDevices`
- `MobileMutations`
- `MobileSyncState`

Required test functions:

- `authentify()` for force-login.
- One dataclass class function.
- One entity class function.
- One singleton function.
- One datastore function for mobile capability discovery.
- Optional deduplicating mutation push function.
- Optional delta pull function returning changes and tombstones.

Seed data must be deterministic. Include stable entity keys, known stamps, related entities, image/blob fixtures, a stale-stamp test case, and a deletion/tombstone case.

Never use a production database for integration tests. Test setup must be idempotent and resettable.

---

## 16. Security and privacy requirements

- HTTPS mandatory in production.
- No secrets in source code, logs, fixture files, analytics, or crash payloads.
- Credentials stored only through a secure-store adapter and only when the app opts in.
- Session cookies are opaque secrets; redact them everywhere.
- SQLite database is scoped by app/server/user/tenant. Provide optional encryption-at-rest integration; document platform backup behavior.
- Logout clears the active session cookie, user context, secure credentials selected for deletion, and user-scoped cache/outbox according to caller policy.
- Account switch blocks old outbox replay until the prior account is explicitly resumed or its mutations are exported/cancelled.
- Privilege checks are enforced by 4D server. Client-side visibility is not authorization.
- Do not expose arbitrary server function invocation in UI code without application-level allowlists.
- Validate upload MIME type, size, and local URI access before upload.
- Push payloads must not contain sensitive business data; fetch details after app authentication.
- Device registration uses app-generated installation IDs, not IMEI/serial/device hardware identifiers.
- Provide configurable retention and cache-clear APIs.
- Error objects must redact auth headers and sensitive request bodies by default.

---

## 17. Acceptance criteria and test plan

Every requirement below must be automated where possible. Device-only behaviors require documented manual test scripts and CI device coverage.

### A. Build, packaging, and Expo compatibility

1. `@4d/core` imports in Node.js tests without React Native or Expo modules.
2. Expo example installs using supported Expo SDK and React Native versions.
3. iOS and Android development builds compile.
4. Expo Go compatibility is explicitly documented; features requiring custom native modules fail with a clear capability error, not a runtime crash.
5. ESM exports resolve correctly; TypeScript declarations are included.
6. Package does not import Node built-ins into React Native bundles.
7. No duplicate React dependency is bundled by `@4d/react`.

### B. URI and protocol

1. Golden URI tests cover catalog, catalog all, dataclass, entity key, entity attribute, entity set, singleton, upload, query parameters, Unicode path values, reserved characters, and repeated query values.
2. Dataclass/function/attribute case is preserved.
3. Query values are encoded once.
4. Path traversal and absolute-path injection are rejected.
5. Request fixtures match method, URI, headers, body, and response decoding.
6. Unknown server response fields survive in raw response metadata.

### C. Authentication/session

1. Force-login invokes exactly `POST /rest/$catalog/authentify` with a JSON argument array.
2. Directory login invokes exactly `POST /rest/$directory/login` with required 4D headers.
3. Failed login does not set authenticated state.
4. Successful login changes state only after successful server response and cookie/session establishment.
5. Parallel login requests share one operation.
6. Parallel session-expiry responses do not create multiple re-authentication attempts.
7. Only idempotent GET requests may be retried automatically.
8. POST timeout becomes `unknown-outcome`.
9. Cold restart with a valid persistent cookie restores the session without opening a duplicate session.
10. Cold restart without a valid cookie returns `needs-authentication`.
11. Logout clears local session state and verified cookie store.
12. No session cookie, password, or token appears in logs or serialized errors.
13. iOS and Android cookie persistence tested on physical devices and supported OS versions.
14. Session/license-limit response is surfaced without infinite retry.

### D. Catalog and codegen

1. `$catalog`, `$catalog/$all`, and `$catalog/{DataClass}` decode.
2. Catalog raw JSON is retained.
3. Generated output is byte-deterministic.
4. Long64 defaults to string.
5. Date defaults to string.
6. Image/blob become deferred descriptors.
7. Read-only/calculated metadata is represented as readonly in generated types where known.
8. Unknown attribute kinds do not crash codegen; they produce `unknown` plus a warning.
9. Generated file cleanup removes only previously manifested files.

### E. ORDA data access

1. Query supports filter/order/attributes/expand/top/skip.
2. Pagination uses server count/sent/first metadata without silently assuming all records were returned.
3. Entity response preserves `__KEY` and `__STAMP`.
4. Update without `__KEY` or `__STAMP` is rejected locally.
5. Update sends exact current stamp.
6. Stale stamp returns typed conflict with raw server payload.
7. Create and update response values reflect server triggers/calculated attributes.
8. Batch write with atomic flag uses documented `$atomic` behavior.
9. Class, entity, datastore, and singleton function calls use POST and JSON argument arrays.
10. Function calls are rejected locally if the application allowlist disallows them.
11. Entity-set creation, paging, expiration handling, and release are tested.
12. Deferred relations remain deferred unless explicitly expanded.

### F. Media

1. Image upload uses `$rawPict=true`.
2. Binary upload uses `$binary=true`.
3. Upload body is binary, not JSON/base64.
4. Uploaded ID is assignable to an entity attribute through update.
5. Protected image fetch uses SDK transport and works with the authenticated session.
6. Image cache invalidates when version/`__STAMP` changes.
7. Account switch/logout clears protected media cache.
8. Large uploads support timeout, cancellation, and progress where transport permits.

### G. Offline and synchronization

1. Read cache serves last-known result with an explicit cache/freshness marker.
2. Offline query with no cache returns a typed offline-miss result.
3. Mutation enqueue is atomic and durable across process restart.
4. Outbox replay preserves sequence order.
5. User/tenant changes block old-scope replay.
6. Successful mutation marks completed and updates local entity cache.
7. Stale stamp creates conflict and retains local draft.
8. Timeout after write dispatch creates `unknown-outcome`.
9. Unknown outcome is not automatically replayed.
10. Deduplicated replay is enabled only with server capability.
11. Delta sync requires advertised/verified provider; no assumption that GlobalStamp alone tracks deletions.
12. Tombstones remove cached entities only when supplied by verified sync contract.
13. Entity sets are never used as local offline cache.
14. Pending attachments upload before the dependent entity mutation, unless server contract supports atomic attachment association.

### H. React integration

1. Provider exposes one stable client instance.
2. Hooks subscribe/unsubscribe without leaks.
3. Query keys isolate server/application/user/tenant.
4. Logout/account switch invalidates user-scoped query state.
5. Hook cancellation aborts in-flight GET where transport supports AbortSignal.
6. Core remains usable without React package.

### I. Reference-server and device matrix

Test at minimum:
- One currently supported 4D release and one prior supported release.
- Force-login and directory login where available.
- iOS simulator + physical iOS device.
- Android emulator + physical Android device.
- Cold start, background/foreground, network loss/recovery, session expiry.
- HTTPS production-like deployment and local development deployment.

A compatibility ledger entry is `verified` only after all applicable tests pass. If a behavior differs by 4D version or platform, record separate rows rather than weakening the test.

---

## 18. Release plan

### M0 — Protocol spike
- Establish reference 4D server and seeded project.
- Verify force-login, directory login, cookies, logout, query, update, delete, functions, entity sets, uploads, and image retrieval.
- Record exact raw HTTP fixtures.
- Test Expo fetch/native cookie behavior on iOS and Android.
- Publish compatibility ledger.

### M1 — Core REST SDK
- Transport and URI builder.
- Typed errors.
- Session state machine.
- Catalog.
- DataClass query/get/create/update/delete.
- Function invocation.
- Entity-set lifecycle.
- Unit and fixture tests.

### M2 — Expo runtime
- Secure store.
- Cookie persistence adapter.
- Native transport if required.
- File/media integration.
- Network and app lifecycle.
- Device tests.

### M3 — Context and React integration
- Context manager.
- Provider and hooks.
- Auth state subscriptions.
- Example Expo application.
- Account/tenant isolation.

### M4 — Offline foundation
- SQLite driver.
- Read cache.
- Durable outbox.
- Conflict/unknown-outcome states.
- Explicit sync provider interface.

### M5 — Mobile service extension
- Capability discovery.
- Bootstrap.
- Device registration.
- Push-token registration.
- Delta sync and tombstones.
- Mutation deduplication.
- Server-side reference component.

### M6 — Codegen and production hardening
- Catalog pull CLI.
- Codegen.
- Schema/fixture validation.
- Documentation and migration guides.
- Performance, security, and upgrade testing.

Do not release offline synchronization as production-ready before M0 verifies the server-side change feed and mutation semantics.

---

## 19. Definition of done

The project is ready for its first stable major release when:

- A new Expo app can connect and authenticate against a supported 4D server using documented configuration.
- Catalog and ORDA data access work without custom app-level HTTP code.
- Session behavior is reliable across cold starts on iOS and Android.
- Context is scoped and isolated correctly.
- CRUD, exposed functions, relationships, paging, entity sets, uploads, and protected media are covered by reference-server tests.
- Offline read cache and outbox have deterministic, documented behavior.
- Conflicts and unknown write outcomes are never silently discarded or blindly retried.
- Go Mobile-specific services are implemented through an explicit optional server extension with capability discovery.
- Generated TypeScript types are reproducible.
- Compatibility ledger and device test matrix are maintained for each release.

---

## 20. Primary references

### Supplied studies and prototype
- Gemini study: React Native + Expo REST adapter; session, ORDA metadata, query, CRUD, image and cookie considerations.
- GPT study: architecture, transport boundaries, auth modes, entity sets, offline outbox, codegen, milestones and compatibility testing.
- Grok study: cookie jar, URI builder, session manager, DataClass DX and package layout.
- Meta study: strongest treatment of force-login, opaque cookie behavior, entity-set separation, outbox safety and shared fixtures.
- Claude prototype: `FourDClient`, `DataClass`, Expo secure-store adapter, hooks, sync sketch and initial tests. Treat as prototype, not production contract.

### Official 4D references
- 4D Mobile App component: https://github.com/4d/4D-Mobile-App
- 4D REST API documentation: https://developer.4d.com/docs/category/rest-api
- Catalog: https://developer.4d.com/docs/REST/catalog
- Users and sessions: https://developer.4d.com/docs/REST/authUsers.html
- Directory login: https://developer.4d.com/docs/REST/directory
- Manipulating data: https://developer.4d.com/docs/REST/manData
- DataClass API: https://developer.4d.com/docs/category/api-dataclass
- Entity sets: https://developer.4d.com/docs/REST/entityset
- Class functions: https://developer.4d.com/docs/REST/classFunctions
- Upload: https://developer.4d.com/docs/REST/upload
- `$method`: https://developer.4d.com/docs/REST/method
- `$atomic` / `$atOnce`: https://developer.4d.com/docs/REST/atomic_%24atonce
- 4D Mobile App Server component: https://github.com/4d/4D-Mobile-App-Server
- Existing Flutter study/reference: https://github.com/miyako/4d-flutter

### React Native / Expo references
- Expo SecureStore: https://docs.expo.dev/versions/latest/sdk/securestore/
- Expo SQLite: https://docs.expo.dev/versions/latest/sdk/sqlite/
- Expo Network: https://docs.expo.dev/versions/latest/sdk/network/
- Expo FileSystem: https://docs.expo.dev/versions/latest/sdk/filesystem/
- Expo ImagePicker: https://docs.expo.dev/versions/latest/sdk/imagepicker/
- Expo DocumentPicker: https://docs.expo.dev/versions/latest/sdk/document-picker/
- Expo Notifications: https://docs.expo.dev/versions/latest/sdk/notifications/
- Expo BackgroundTask: https://docs.expo.dev/versions/latest/sdk/background-task/
- Expo Linking: https://docs.expo.dev/versions/latest/sdk/linking/

---

## 21. Decisions that must remain explicit before implementation

These are not reasons to block the architecture, but they must be resolved by M0 or documented as version-specific:

1. Exact cookie persistence behavior for Expo `fetch` on supported iOS and Android versions.
2. Whether a native cookie manager or native HTTP transport is required for reliable session reuse.
3. Server-side logout behavior for each supported 4D configuration.
4. Exact response shapes for create/update/delete and all error forms.
5. Exact `__STAMP` conflict response variants.
6. `$attributes`, `$expand`, `$asArray`, query parameter encoding, and entity-set release syntax by supported 4D version.
7. Long64/date/time/object/collection wire encodings.
8. Authenticated image/blob access through native transport.
9. Which Go Mobile workflows require the optional server extension rather than standard REST.
10. The official change-feed/tombstone mechanism for offline synchronization; do not promote the prototype's GlobalStamp approach without verification.

These decisions belong in `docs/compatibility-ledger.md`, with a tested 4D version, platform, fixture, and status for each behavior.
