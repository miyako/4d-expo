import type { FourDClient, QueryOptions, Selection } from "@4d/core";
import { createContext, useContext, type ReactNode } from "react";

export interface FourDQueryCacheAdapter {
  read<T extends object>(
    dataClass: string,
    options: QueryOptions,
  ): Promise<{ selection: Selection<T>; fetchedAt?: string } | null>;
  write<T extends object>(
    dataClass: string,
    options: QueryOptions,
    selection: Selection<T>,
  ): Promise<void>;
}

export interface FourDSyncStateShape {
  syncing: boolean;
  pending: number;
  lastSyncedAt?: string;
  lastError?: unknown;
  deltaSyncSupported?: boolean;
  [key: string]: unknown;
}

export interface FourDSyncAdapter {
  getState(): FourDSyncStateShape;
  subscribe(listener: (state: FourDSyncStateShape) => void): () => void;
  sync(): Promise<unknown>;
}

export interface FourDProviderProps {
  client: FourDClient;
  /** Optional cache adapter, normally backed by @4d/offline. */
  queryCache?: FourDQueryCacheAdapter;
  /** Optional sync engine adapter, normally an @4d/offline SyncEngine. */
  sync?: FourDSyncAdapter;
  children?: ReactNode;
}

export interface FourDReactContextValue {
  client: FourDClient;
  queryCache?: FourDQueryCacheAdapter;
  sync?: FourDSyncAdapter;
}

const FourDReactContext = createContext<FourDReactContextValue | null>(null);

export function FourDProvider(props: FourDProviderProps) {
  const value: FourDReactContextValue = {
    client: props.client,
    queryCache: props.queryCache,
    sync: props.sync,
  };
  return <FourDReactContext.Provider value={value}>{props.children}</FourDReactContext.Provider>;
}

export function useFourDReactContext(): FourDReactContextValue {
  const value = useContext(FourDReactContext);
  if (!value) {
    throw new Error("useFourD* hooks must be used inside a <FourDProvider>");
  }
  return value;
}
