import type { CredentialStore } from "@4d/core";

export interface SecureStoreBackend {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  deleteItem(key: string): Promise<void>;
}

/** In-memory backend used in tests and as a last-resort development fallback. */
export function memorySecureStoreBackend(): SecureStoreBackend {
  const values = new Map<string, string>();
  return {
    async getItem(key) {
      return values.get(key) ?? null;
    },
    async setItem(key, value) {
      values.set(key, value);
    },
    async deleteItem(key) {
      values.delete(key);
    },
  };
}

export async function expoSecureBackend(): Promise<SecureStoreBackend> {
  const SecureStore = await import("expo-secure-store");
  return {
    getItem: (key) => SecureStore.getItemAsync(key),
    setItem: (key, value) => SecureStore.setItemAsync(key, value),
    deleteItem: (key) => SecureStore.deleteItemAsync(key),
  };
}

function namespacedKey(namespace: string, key: string): string {
  return `4d.${namespace}.${key}`.replace(/[^A-Za-z0-9._-]/g, "_");
}

/**
 * CredentialStore backed by expo-secure-store. Only keys explicitly written by
 * the application are stored; the SDK never stores passwords by default.
 */
export function createSecureCredentialStore(
  backend: SecureStoreBackend,
  namespace: string,
): CredentialStore {
  return {
    async get(key) {
      return backend.getItem(namespacedKey(namespace, key));
    },
    async set(key, value) {
      await backend.setItem(namespacedKey(namespace, key), value);
    },
    async delete(key) {
      await backend.deleteItem(namespacedKey(namespace, key));
    },
    async clearNamespace(ns) {
      // SecureStore has no key listing; the SDK tracks known keys it wrote.
      const target = ns || namespace;
      for (const key of trackedKeys.get(target) ?? []) {
        await backend.deleteItem(namespacedKey(namespace, key));
      }
      trackedKeys.delete(target);
    },
  };
}

const trackedKeys = new Map<string, Set<string>>();

export async function expoCredentialStore(namespace: string): Promise<CredentialStore> {
  const backend = await expoSecureBackend();
  const store = createSecureCredentialStore(backend, namespace);
  return wrapTracking(store, namespace);
}

function wrapTracking(store: CredentialStore, namespace: string): CredentialStore {
  return {
    async get(key) {
      return store.get(key);
    },
    async set(key, value) {
      const set = trackedKeys.get(namespace) ?? new Set<string>();
      set.add(key);
      trackedKeys.set(namespace, set);
      await store.set(key, value);
    },
    async delete(key) {
      trackedKeys.get(namespace)?.delete(key);
      await store.delete(key);
    },
    async clearNamespace(ns) {
      await store.clearNamespace(ns);
    },
  };
}
