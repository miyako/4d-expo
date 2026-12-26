import { FourDError } from "../errors/four-d-error.js";
import type { CoreRequester, RequestOptions } from "../client/requester.js";
import type {
  DataClass,
  Entity,
  EntitySet,
  FourDKey,
  MutationOptions,
  QueryBuilder,
  QueryOptions,
  Selection,
} from "../types.js";
import { DefaultEntitySet } from "../entity-set/entity-set.js";
import { parseEntityResponse, parseSelection, unwrapResult } from "./parse.js";

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function applyQueryParams(
  requester: CoreRequester,
  options: QueryOptions,
  overrides: Record<string, string | number | boolean> = {},
): Record<string, string | number | boolean | undefined> {
  const { defaultPageSize, maxPageSize } = requester.configuration;
  if (options.params && options.params.length > 0) {
    throw new FourDError(
      "unsupported",
      "Parameter placeholders are not part of the standard 4D REST query contract; pass a literal $filter expression",
      { details: { operation: "query" } },
    );
  }
  let top = options.top;
  if (top !== undefined) {
    if (!Number.isInteger(top) || top < 0) {
      throw new FourDError("validation", "top must be a non-negative integer");
    }
    if (top > maxPageSize) {
      throw new FourDError("validation", `top exceeds maxPageSize (${maxPageSize})`);
    }
  } else {
    top = defaultPageSize;
  }
  if (options.skip !== undefined && (!Number.isInteger(options.skip) || options.skip < 0)) {
    throw new FourDError("validation", "skip must be a non-negative integer");
  }
  const params: Record<string, string | number | boolean | undefined> = {
    ...options.extra,
  };
  if (options.filter !== undefined) params.$filter = options.filter;
  if (options.orderBy !== undefined) params.$orderby = options.orderBy;
  if (options.attributes && options.attributes.length > 0) {
    params.$attributes = options.attributes.join(",");
  }
  if (options.expand && options.expand.length > 0) params.$expand = options.expand.join(",");
  params.$top = top;
  if (options.skip !== undefined) params.$skip = options.skip;
  if (options.timeoutSeconds !== undefined) params.$timeout = options.timeoutSeconds;
  if (options.asArray !== undefined) params.$asArray = options.asArray;
  for (const [key, value] of Object.entries(overrides)) params[key] = value;
  return params;
}


export class DefaultDataClass<T extends object> implements DataClass<T> {
  readonly name: string;
  private readonly requester: CoreRequester;

  constructor(name: string, requester: CoreRequester) {
    this.name = name;
    this.requester = requester;
  }

  private validateName(): void {
    if (!this.name || typeof this.name !== "string") {
      throw new FourDError("validation", "DataClass name is required");
    }
  }

  private async queryRaw(
    options: QueryOptions = {},
    overrides: Record<string, string | number | boolean> = {},
  ): Promise<Selection<T>> {
    this.validateName();
    const params = applyQueryParams(this.requester, options, overrides);
    const url = this.requester.uri.withQuery(this.requester.uri.dataClass(this.name), params);
    const response = await this.requester.request<unknown>("GET", url, {
      signal: options.signal,
      operation: `query:${this.name}`,
    });
    return parseSelection<T>(response.data, options.skip ?? 0);
  }

  async query(options: QueryOptions = {}): Promise<Selection<T>> {
    return this.queryRaw(options);
  }

  queryBuilder(): QueryBuilder<T> {
    const self = this;
    const state: QueryOptions = {};
    const params: unknown[] = [];
    const builder: QueryBuilder<T> = {
      filter(expression: string, ...values: unknown[]) {
        state.filter = expression;
        if (values.length > 0) params.push(...values);
        return this;
      },
      orderBy(expression: string) {
        state.orderBy = expression;
        return this;
      },
      select(...attributes: string[]) {
        state.attributes = attributes;
        return this;
      },
      expand(...relations: string[]) {
        state.expand = relations;
        return this;
      },
      limit(top: number) {
        state.top = top;
        return this;
      },
      offset(skip: number) {
        state.skip = skip;
        return this;
      },
      timeout(seconds: number) {
        state.timeoutSeconds = seconds;
        return this;
      },
      async execute() {
        if (params.length > 0) {
          throw new FourDError(
            "unsupported",
            "Parameter placeholders are not part of the standard 4D REST query contract",
            { details: { operation: `query:${self.name}` } },
          );
        }
        return self.query({ ...state });
      },
      async first() {
        const selection = await builder.execute();
        return selection.entities[0] ?? null;
      },
    };
    return builder;
  }

  async get(
    key: FourDKey,
    options: Pick<QueryOptions, "attributes" | "expand" | "signal"> = {},
  ): Promise<Entity<T>> {
    this.validateName();
    const params: Record<string, string | number | boolean | undefined> = {};
    if (options.attributes && options.attributes.length > 0) params.$attributes = options.attributes.join(",");
    if (options.expand && options.expand.length > 0) params.$expand = options.expand.join(",");
    const url = this.requester.uri.withQuery(this.requester.uri.entity(this.name, key), params);
    const response = await this.requester.request<unknown>("GET", url, {
      signal: options.signal,
      operation: `get:${this.name}:${key}`,
    });
    return parseEntityResponse<T>(response.data, `get:${this.name}:${key}`);
  }

  async create(values: Partial<T>, options: MutationOptions = {}): Promise<Entity<T>> {
    this.validateName();
    const body: Record<string, unknown> = { ...(values as Record<string, unknown>) };
    delete body.__KEY;
    delete body.__STAMP;
    const url = this.requester.uri.withQuery(this.requester.uri.dataClass(this.name), {
      $method: "update",
    });
    const response = await this.requester.request<unknown>("POST", url, {
      body,
      signal: options.signal,
      timeoutMs: options.timeoutMs,
      headers: options.idempotency ? { "x-4d-idempotency-key": options.idempotency.key } : undefined,
      operation: `create:${this.name}`,
    });
    return parseEntityResponse<T>(response.data, `create:${this.name}`);
  }

  async update(
    entity: Pick<Entity<T>, "__KEY" | "__STAMP">,
    changes: Partial<T>,
    options: MutationOptions = {},
  ): Promise<Entity<T>> {
    this.validateName();
    if (!entity || entity.__KEY === undefined || entity.__KEY === null || entity.__KEY === "") {
      throw new FourDError("validation", "Update requires __KEY", {
        details: { operation: `update:${this.name}` },
      });
    }
    if (typeof entity.__STAMP !== "number") {
      throw new FourDError("validation", "Update requires a numeric __STAMP", {
        details: { operation: `update:${this.name}` },
      });
    }
    const body = {
      ...(changes as Record<string, unknown>),
      __KEY: String(entity.__KEY),
      __STAMP: entity.__STAMP,
    };
    delete (body as Record<string, unknown>).__ENTITYMODEL;
    const url = this.requester.uri.withQuery(this.requester.uri.dataClass(this.name), {
      $method: "update",
    });
    const response = await this.requester.request<unknown>("POST", url, {
      body,
      signal: options.signal,
      timeoutMs: options.timeoutMs,
      headers: options.idempotency ? { "x-4d-idempotency-key": options.idempotency.key } : undefined,
      operation: `update:${this.name}:${entity.__KEY}`,
    });
    return parseEntityResponse<T>(response.data, `update:${this.name}`);
  }

  async saveMany(
    rows: readonly (Partial<T> & Partial<Pick<Entity<T>, "__KEY" | "__STAMP">>)[],
    options: MutationOptions & { atomic?: boolean } = {},
  ): Promise<Entity<T>> {
    this.validateName();
    if (!Array.isArray(rows)) {
      throw new FourDError("validation", "saveMany requires an array of rows", {
        details: { operation: `saveMany:${this.name}` },
      });
    }
    if (rows.length === 0) {
      throw new FourDError("validation", "saveMany requires at least one row", {
        details: { operation: `saveMany:${this.name}` },
      });
    }
    const body = rows.map((row) => {
      const copy: Record<string, unknown> = { ...(row as Record<string, unknown>) };
      if (copy.__KEY !== undefined) copy.__KEY = String(copy.__KEY);
      return copy;
    });
    const query: Record<string, string | number | boolean> = { $method: "update" };
    if (options.atomic === true) query.$atomic = true;
    const url = this.requester.uri.withQuery(this.requester.uri.dataClass(this.name), query);
    const response = await this.requester.request<unknown>("POST", url, {
      body,
      signal: options.signal,
      timeoutMs: options.timeoutMs,
      headers: options.idempotency ? { "x-4d-idempotency-key": options.idempotency.key } : undefined,
      operation: `saveMany:${this.name}`,
    });
    // 4D processes every row in the array but returns one entity object: the
    // final row written. Do not pretend that this response contains all rows.
    return parseEntityResponse<T>(response.data, `saveMany:${this.name}`);
  }

  async delete(key: FourDKey, options: MutationOptions = {}): Promise<void> {
    this.validateName();
    const url = this.requester.uri.withQuery(this.requester.uri.entity(this.name, key), {
      $method: "delete",
    });
    await this.requester.request<unknown>("POST", url, {
      signal: options.signal,
      timeoutMs: options.timeoutMs,
      operation: `delete:${this.name}:${key}`,
    });
  }

  async deleteWhere(filter: string, options: MutationOptions = {}): Promise<void> {
    this.validateName();
    let guard = 0;
    for (;;) {
      const selection = await this.queryRaw({ filter, top: this.requester.configuration.maxPageSize });
      if (selection.entities.length === 0) return;
      for (const entity of selection.entities) {
        await this.delete(entity.__KEY, options);
      }
      guard += 1;
      if (guard > 1000) {
        throw new FourDError("protocol", "deleteWhere did not converge");
      }
    }
  }

  async call<R = unknown>(functionName: string, ...args: unknown[]): Promise<R> {
    this.validateName();
    this.requester.assertFunctionAllowed(functionName);
    const response = await this.requester.request<unknown>(
      "POST",
      this.requester.uri.dataClassFunction(this.name, functionName),
      {
        body: args,
        operation: `function:${this.name}.${functionName}`,
      },
    );
    return unwrapResult<R>(response);
  }

  async callOn<R = unknown>(key: FourDKey, functionName: string, ...args: unknown[]): Promise<R> {
    this.validateName();
    this.requester.assertFunctionAllowed(functionName);
    const response = await this.requester.request<unknown>(
      "POST",
      this.requester.uri.entityFunction(this.name, key, functionName),
      {
        body: args,
        operation: `entityFunction:${this.name}:${key}.${functionName}`,
      },
    );
    return unwrapResult<R>(response);
  }

  async openEntitySet(options: QueryOptions = {}): Promise<EntitySet<T>> {
    const selection = await this.queryRaw(options, { $method: "entityset" });
    if (!selection.entitySetId) {
      throw new FourDError("protocol", "Server did not return an entity set identifier", {
        details: { raw: selection.raw, operation: `openEntitySet:${this.name}` },
      });
    }
    return new DefaultEntitySet<T>(selection.entitySetId, this.name, this.requester);
  }
}

export type { RequestOptions };
