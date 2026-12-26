import { FourDError } from "../errors/four-d-error.js";
import type { Entity, Selection } from "../types.js";
import type { HttpResponse } from "../transport/types.js";

function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parseSelection<T extends object>(raw: unknown, fallbackFirst = 0): Selection<T> {
  if (Array.isArray(raw)) {
    const entities = raw.filter(isObject) as Entity<T>[];
    return {
      entities,
      count: entities.length,
      first: fallbackFirst,
      sent: entities.length,
      raw,
    };
  }
  if (!isObject(raw)) {
    throw new FourDError("protocol", "Unexpected selection response shape", {
      details: { raw, operation: "query" },
    });
  }
  let root: Record<string, unknown> = raw;
  if (Array.isArray(raw.result)) {
    root = { ...raw, data: raw.result };
  }
  const data = root.data ?? root.entities ?? root.__ENTITIES;
  const entities = (Array.isArray(data) ? data.filter(isObject) : []) as Entity<T>[];
  const count = typeof root.__COUNT === "number" ? root.__COUNT : entities.length;
  const sent = typeof root.__SENT === "number" ? root.__SENT : entities.length;
  const first =
    typeof root.__FIRST === "number" ? root.__FIRST : fallbackFirst;
  const entitySetIdRaw = root.__entitySet ?? root.__ENTITYSET ?? root.__entitySetId ?? root.entitySetId;
  const globalStampRaw = root.__GlobalStamp ?? root.__globalStamp;
  return {
    entities,
    count,
    first,
    sent,
    entityModel:
      typeof root.__entityModel === "string"
        ? root.__entityModel
        : typeof root.__DATACLASS === "string"
          ? root.__DATACLASS
          : undefined,
    globalStamp: typeof globalStampRaw === "number" ? globalStampRaw : undefined,
    entitySetId: typeof entitySetIdRaw === "string" ? entitySetIdRaw : undefined,
    raw,
  };
}

export function parseEntityResponse<T extends object>(raw: unknown, operation: string): Entity<T> {
  let candidate = raw;
  if (Array.isArray(candidate)) {
    if (candidate.length === 0) {
      throw new FourDError("protocol", "Server returned no entity", {
        details: { raw, operation },
      });
    }
    candidate = candidate[0];
  }
  if (isObject(candidate) && "result" in candidate && isObject(candidate.result) && !("__KEY" in candidate)) {
    candidate = candidate.result;
  }
  if (!isObject(candidate)) {
    throw new FourDError("protocol", "Unexpected entity response shape", {
      details: { raw, operation },
    });
  }
  const entity = candidate as Record<string, unknown>;
  if (typeof entity.__KEY !== "string" && typeof entity.__KEY !== "number") {
    throw new FourDError("protocol", "Entity response is missing __KEY", {
      details: { raw, operation },
    });
  }
  return { ...candidate, __KEY: String(entity.__KEY) } as Entity<T>;
}

export function unwrapResult<R>(response: HttpResponse<unknown>): R {
  const data = response.data;
  if (isObject(data) && "result" in data) {
    return data.result as R;
  }
  return data as R;
}

