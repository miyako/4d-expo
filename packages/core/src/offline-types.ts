import type { SerializedFourDError } from "./errors/four-d-error.js";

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
  mutationId: string;
  sequence: number;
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

export interface CachedEntity {
  applicationId: string;
  serverId: string;
  userId?: string;
  tenantId?: string;
  dataClass: string;
  entityKey: string;
  stamp?: number;
  payload: unknown;
  fetchedAt: string;
}

export interface CachedQuery {
  cacheKey: string;
  applicationId: string;
  serverId: string;
  userId?: string;
  tenantId?: string;
  dataClass: string;
  query: unknown;
  resultKeys: string[];
  responseMeta?: unknown;
  fetchedAt: string;
  expiresAt?: string;
}
