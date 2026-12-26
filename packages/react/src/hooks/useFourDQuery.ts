import {
  FourDError,
  isFourDError,
  type FourDClient,
  type QueryOptions,
  type Selection,
} from "@4d/core";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useFourDReactContext } from "../provider/provider.js";

export type CachePolicy =
  | "network-only"
  | "cache-first"
  | "stale-while-revalidate"
  | "offline-only";

export interface UseFourDQueryOptions extends QueryOptions {
  enabled?: boolean;
  cachePolicy?: CachePolicy;
}

export interface QueryHookResult<T extends object> {
  data?: Selection<T>;
  selection?: Selection<T>;
  loading: boolean;
  fetching: boolean;
  error?: FourDError;
  source?: "network" | "cache";
  stale?: boolean;
  /** True when offline-only found no cached result. */
  offlineMiss?: boolean;
  refetch(): void;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return `{${keys
    .map((key) => `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`)
    .join(",")}}`;
}

export function buildReactQueryKey(client: FourDClient, dataClass: string, options: QueryOptions): string {
  const session = client.session.state();
  const context = client.context.current();
  return stableStringify({
    serverId: context.serverId,
    applicationId: context.applicationId,
    userId: context.userId ?? "",
    tenantId: context.tenantId ?? "",
    dataClass,
    filter: options.filter,
    params: options.params,
    orderBy: options.orderBy,
    attributes: options.attributes,
    expand: options.expand,
    top: options.top,
    skip: options.skip,
    asArray: options.asArray,
    extra: options.extra,
    auth: session.status,
  });
}

interface QueryState<T extends object> {
  key: string;
  data?: Selection<T>;
  error?: FourDError;
  source?: "network" | "cache";
  stale?: boolean;
  offlineMiss?: boolean;
  fetching: boolean;
  loaded: boolean;
}

export function useFourDQuery<T extends object = Record<string, unknown>>(
  dataClass: string,
  options: UseFourDQueryOptions = {},
): QueryHookResult<T> {
  const { client, queryCache } = useFourDReactContext();
  const { enabled = true, cachePolicy = "network-only", ...queryOptions } = options;

  // Re-render on session/context changes so query keys isolate users/tenants.
  // Snapshot values are primitives so useSyncExternalStore stays stable.
  const authStatus = useSyncExternalStore(
    (listener) => client.session.subscribe(listener),
    () => client.session.state().status,
    () => client.session.state().status,
  );
  const scopeSnapshot = useSyncExternalStore(
    (listener) => client.context.subscribe(listener),
    () => {
      const context = client.context.current();
      return `${context.serverId}\u0000${context.applicationId}\u0000${context.userId ?? ""}\u0000${context.tenantId ?? ""}`;
    },
    () => {
      const context = client.context.current();
      return `${context.serverId}\u0000${context.applicationId}\u0000${context.userId ?? ""}\u0000${context.tenantId ?? ""}`;
    },
  );

  const key = useMemo(
    () => buildReactQueryKey(client, dataClass, queryOptions),
    [client, dataClass, authStatus, scopeSnapshot, queryOptions.filter, queryOptions.orderBy, queryOptions.top, queryOptions.skip, queryOptions.attributes, queryOptions.expand, queryOptions.asArray, queryOptions.extra, queryOptions.params],
  );
  const [tick, setTick] = useState(0);
  const [state, setState] = useState<QueryState<T>>({
    key,
    fetching: false,
    loaded: false,
  });
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    abortRef.current?.abort();
    if (!enabled) {
      setState({ key, fetching: false, loaded: false });
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    let active = true;

    const start = async () => {
      setState((prev) => ({
        ...prev,
        key,
        fetching: true,
        loaded: false,
        error: undefined,
        offlineMiss: undefined,
      }));

      const readCache = async (): Promise<boolean> => {
        if (!queryCache) return false;
        try {
          const cached = await queryCache.read<T>(dataClass, queryOptions);
          if (!active || controller.signal.aborted) return true;
          if (cached) {
            setState({
              key,
              data: cached.selection,
              source: "cache",
              stale: true,
              fetching: cachePolicy !== "cache-first",
              loaded: true,
            });
            return true;
          }
        } catch {
          // cache read failures are treated as misses
        }
        return false;
      };

      try {
        if (cachePolicy !== "network-only") {
          const hit = await readCache();
          if (hit && cachePolicy === "cache-first") {
            if (active) setState((prev) => ({ ...prev, fetching: false }));
            return;
          }
          if (!hit && cachePolicy === "offline-only") {
            if (active) {
              setState({
                key,
                error: new FourDError("not-found", "No cached result is available offline", {
                  details: { operation: `query:${dataClass}`, retryable: false },
                }),
                offlineMiss: true,
                fetching: false,
                loaded: true,
              });
            }
            return;
          }
          if (cachePolicy === "offline-only") {
            if (active) setState((prev) => ({ ...prev, fetching: false, loaded: true }));
            return;
          }
        }

        const selection = await client.dataClass<T>(dataClass).query({
          ...queryOptions,
          signal: controller.signal,
        });
        if (!active || controller.signal.aborted) return;
        setState({
          key,
          data: selection,
          source: "network",
          stale: false,
          fetching: false,
          loaded: true,
        });
        if (queryCache) {
          try {
            await queryCache.write<T>(dataClass, queryOptions, selection);
          } catch {
            // cache write failure does not affect network result
          }
        }
      } catch (error) {
        if (!active || controller.signal.aborted) return;
        if (isFourDError(error) && error.kind === "aborted") return;
        setState({
          key,
          error: isFourDError(error)
            ? error
            : new FourDError("protocol", error instanceof Error ? error.message : String(error)),
          fetching: false,
          loaded: true,
        });
      }
    };

    void start();
    return () => {
      active = false;
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [client, dataClass, key, enabled, cachePolicy, queryCache, tick]);

  const refetch = useCallback(() => setTick((v) => v + 1), []);
  const current = state.key === key ? state : { key, fetching: false, loaded: false };
  return {
    data: current.data,
    selection: current.data,
    loading: enabled && !current.loaded,
    fetching: current.fetching,
    error: current.error,
    source: current.source,
    stale: current.stale,
    offlineMiss: current.offlineMiss,
    refetch,
  };
}
