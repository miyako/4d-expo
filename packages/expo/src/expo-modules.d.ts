// Minimal ambient declarations so @4d/expo can be built without installing the
// optional Expo peer dependencies. Runtime code imports them dynamically.

declare module "expo-secure-store" {
  export function getItemAsync(key: string, options?: unknown): Promise<string | null>;
  export function setItemAsync(key: string, value: string, options?: unknown): Promise<void>;
  export function deleteItemAsync(key: string, options?: unknown): Promise<void>;
}

declare module "expo-file-system" {
  export const cacheDirectory: string | null;
  export const documentDirectory: string | null;
  export class File {
    constructor(...parts: (string | { uri: string })[]);
    exists: boolean;
    uri: string;
    bytes(): Promise<Uint8Array>;
    delete(): void;
  }
  export function readAsStringAsync(uri: string, options?: { encoding?: string }): Promise<string>;
  export function deleteAsync(uri: string, options?: { idempotent?: boolean }): Promise<void>;
}

declare module "expo-sqlite" {
  export interface SQLiteBindValue {}
  export interface SQLiteDatabase {
    execAsync(sql: string): Promise<void>;
    runAsync(sql: string, params?: unknown[]): Promise<{ changes: number }>;
    getAllAsync<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
    getFirstAsync<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T | null>;
    closeAsync(): Promise<void>;
  }
  export function openDatabaseAsync(name: string): Promise<SQLiteDatabase>;
}

declare module "expo-network" {
  export function getNetworkStateAsync(): Promise<{
    isConnected?: boolean;
    isInternetReachable?: boolean;
    type?: string;
  }>;
  export function addNetworkStateListener(
    listener: (state: { isConnected?: boolean; isInternetReachable?: boolean }) => void,
  ): { remove(): void };
}

declare module "react-native" {
  export const AppState: {
    currentState: string;
    addEventListener(type: "change", listener: (state: string) => void): { remove(): void };
  };
}
