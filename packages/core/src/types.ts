import type { OutboxMutation } from "./offline-types.js";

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
    [key: string]: unknown;
  };
}

export interface Selection<T extends object> {
  entities: Entity<T>[];
  count: number;
  first: number;
  sent: number;
  entityModel?: string;
  globalStamp?: number;
  entitySetId?: string;
  raw: unknown;
}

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
  /** Additional documented query parameters passed through unmodified. */
  extra?: Readonly<Record<string, string | number | boolean>>;
}

export interface QueryBuilder<T extends object> {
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

export interface MutationOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
  /** Application/server extension only; not standard 4D REST. */
  idempotency?: { key: string };
}

export interface TransactionOptions {
  atomic: true;
}

export interface FourDCatalog {
  raw: unknown;
  dataclasses: FourDDataClassMetadata[];
  version?: string;
  hash?: string;
}

export interface FourDCatalogAll {
  raw: unknown;
  dataclasses: FourDDataClassMetadata[];
  singletons?: FourDSingletonMetadata[];
  version?: string;
  hash?: string;
}

export interface FourDAttributeMetadata {
  name: string;
  type?: string;
  kind?: string;
  fieldType?: string;
  sqlType?: string;
  primaryKey?: boolean;
  readOnly?: boolean;
  exposed?: boolean;
  http?: boolean;
  calculated?: boolean;
  index?: boolean;
  relatedDataClass?: string;
  [key: string]: unknown;
}

export interface FourDDataClassMetadata {
  name: string;
  uri?: string;
  primaryKey?: string;
  attributes?: FourDAttributeMetadata[];
  methods?: string[] | Record<string, unknown>;
  exposed?: boolean;
  http?: boolean;
  readOnly?: boolean;
  relations?: unknown;
  [key: string]: unknown;
}

export interface FourDSingletonMetadata {
  name: string;
  uri?: string;
  attributes?: FourDAttributeMetadata[];
  methods?: string[] | Record<string, unknown>;
  exposed?: boolean;
  [key: string]: unknown;
}

export interface FunctionInvoker {
  dataClass<R = unknown>(dataClass: string, functionName: string, args?: readonly unknown[]): Promise<R>;
  entity<R = unknown>(
    dataClass: string,
    key: FourDKey,
    functionName: string,
    args?: readonly unknown[],
  ): Promise<R>;
  datastore<R = unknown>(functionName: string, args?: readonly unknown[]): Promise<R>;
  singleton<R = unknown>(
    singletonName: string,
    functionName: string,
    args?: readonly unknown[],
  ): Promise<R>;
}

export interface EntitySet<T extends object> {
  readonly id: string;
  readonly dataClass: string;
  page(options?: { top?: number; skip?: number; attributes?: string[] }): Promise<Selection<T>>;
  refresh(): Promise<void>;
  release(): Promise<void>;
}

export interface UploadOptions {
  kind: "image" | "binary";
  mimeType: string;
  fileName?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export interface UploadedFile {
  id: string;
  /** Value to assign to a 4D picture/blob attribute, e.g. `{ photo: upload.reference }`. */
  reference: { ID: string };
  raw: unknown;
}

export type FileSource =
  | Uint8Array
  | ArrayBuffer
  | Blob
  | { uri: string; bytes?: Uint8Array | ArrayBuffer; mimeType?: string };

export interface MediaClient {
  upload(source: FileSource, options: UploadOptions): Promise<UploadedFile>;
  imageUri(deferred: DeferredReference, options?: { format?: string; version?: number }): string;
  download(uri: string, options?: { signal?: AbortSignal }): Promise<Uint8Array>;
}

export interface DataClass<T extends object> {
  readonly name: string;

  query(options?: QueryOptions): Promise<Selection<T>>;
  queryBuilder(): QueryBuilder<T>;
  get(
    key: FourDKey,
    options?: Pick<QueryOptions, "attributes" | "expand" | "signal">,
  ): Promise<Entity<T>>;
  create(values: Partial<T>, options?: MutationOptions): Promise<Entity<T>>;
  update(
    entity: Pick<Entity<T>, "__KEY" | "__STAMP">,
    changes: Partial<T>,
    options?: MutationOptions,
  ): Promise<Entity<T>>;
  /**
   * Saves a batch using one 4D `$method=update` request. 4D returns only the
   * final saved entity (the last row), even though every row is processed.
   */
  saveMany(
    rows: readonly (Partial<T> & Partial<Pick<Entity<T>, "__KEY" | "__STAMP">>)[],
    options?: MutationOptions & { atomic?: boolean },
  ): Promise<Entity<T>>;
  delete(key: FourDKey, options?: MutationOptions): Promise<void>;
  deleteWhere(filter: string, options?: MutationOptions): Promise<void>;
  call<R = unknown>(functionName: string, ...args: unknown[]): Promise<R>;
  callOn<R = unknown>(key: FourDKey, functionName: string, ...args: unknown[]): Promise<R>;
  openEntitySet(options?: QueryOptions): Promise<EntitySet<T>>;
}

export interface SyncProvider {
  pull(input: { cursor?: unknown; context: import("./context/context-manager.js").FourDAppContext }): Promise<SyncBatch>;
  push(
    mutations: readonly OutboxMutation[],
    context: import("./context/context-manager.js").FourDAppContext,
  ): Promise<PushBatchResult>;
}

export interface SyncBatch {
  cursor: unknown;
  changes: Array<{ dataClass: string; key: string; stamp?: number; entity: unknown }>;
  tombstones: Array<{ dataClass: string; key: string }>;
  hasMore: boolean;
}

export interface PushBatchResult {
  accepted: Array<{ mutationId: string; result?: unknown }>;
  conflicts?: Array<{ mutationId: string; serverEntity?: unknown }>;
  errors?: Array<{ mutationId: string; message: string; retryable?: boolean }>;
}
