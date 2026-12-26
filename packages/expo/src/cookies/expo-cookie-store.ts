import type { CookieStore } from "@4d/core";
import type { SecureStoreBackend } from "../secure-store/expo-secure-store.js";

interface StoredCookie {
  value: string;
  expiresAt?: number;
}

type CookieJar = Record<string, Record<string, StoredCookie>>;

const STORE_KEY = "4d.cookie-jar";

function parseSetCookie(header: string): {
  name: string;
  value: string;
  expiresAt?: number;
} | null {
  const parts = header.split(";").map((p) => p.trim());
  const first = parts.shift();
  if (!first) return null;
  const eq = first.indexOf("=");
  if (eq <= 0) return null;
  const name = first.slice(0, eq).trim();
  const value = first.slice(eq + 1);
  let expiresAt: number | undefined;
  for (const part of parts) {
    const lower = part.toLowerCase();
    if (lower.startsWith("max-age=")) {
      const seconds = Number(lower.slice("max-age=".length));
      if (Number.isFinite(seconds)) {
        expiresAt = Date.now() + seconds * 1000;
      }
    } else if (lower.startsWith("expires=")) {
      const parsed = Date.parse(part.slice("expires=".length));
      if (!Number.isNaN(parsed)) expiresAt = parsed;
    }
  }
  return { name, value, expiresAt };
}

/**
 * Cookie adapter backed by expo-secure-store.
 *
 * React Native's native cookie jar is authoritative for fetch; this adapter
 * captures Set-Cookie only when the transport exposes it. On platforms where
 * Set-Cookie is not readable, provide a development-build native transport.
 */
export function createSecureCookieStore(
  backend: SecureStoreBackend,
  options: { now?: () => number } = {},
): CookieStore {
  let jar: CookieJar | null = null;
  const now = options.now ?? (() => Date.now());

  async function load(): Promise<CookieJar> {
    if (jar) return jar;
    try {
      const raw = await backend.getItem(STORE_KEY);
      jar = raw ? (JSON.parse(raw) as CookieJar) : {};
    } catch {
      jar = {};
    }
    return jar;
  }

  async function persist(next: CookieJar): Promise<void> {
    jar = next;
    await backend.setItem(STORE_KEY, JSON.stringify(next));
  }

  function hostOf(url: string): string {
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  }

  function prune(hostCookies: Record<string, StoredCookie>): Record<string, StoredCookie> {
    const out: Record<string, StoredCookie> = {};
    for (const [name, cookie] of Object.entries(hostCookies)) {
      if (cookie.expiresAt === undefined || cookie.expiresAt > now()) out[name] = cookie;
    }
    return out;
  }

  return {
    async getForUrl(url) {
      const current = await load();
      const host = hostOf(url);
      const cookies = prune(current[host] ?? {});
      const pairs = Object.entries(cookies).map(([name, c]) => `${name}=${c.value}`);
      return pairs.length > 0 ? pairs.join("; ") : undefined;
    },
    async setFromResponse(url, setCookieHeaders) {
      const current = await load();
      const host = hostOf(url);
      const nextHost = { ...(current[host] ?? {}) };
      for (const header of setCookieHeaders) {
        const parsed = parseSetCookie(header);
        if (!parsed) continue;
        if (parsed.expiresAt !== undefined && parsed.expiresAt <= now()) {
          delete nextHost[parsed.name];
        } else {
          nextHost[parsed.name] = { value: parsed.value, expiresAt: parsed.expiresAt };
        }
      }
      await persist({ ...current, [host]: prune(nextHost) });
    },
    async clearForUrl(url) {
      const current = await load();
      const host = hostOf(url);
      if (!(host in current)) return;
      const next = { ...current };
      delete next[host];
      await persist(next);
    },
    async hasSession(url) {
      const current = await load();
      const host = hostOf(url);
      return Object.keys(prune(current[host] ?? {})).length > 0;
    },
    async getCapabilities() {
      return { persistent: true, readable: true, supportsMultipleDomains: true };
    },
  };
}

export async function expoCookieStore(): Promise<CookieStore> {
  const SecureStore = await import("expo-secure-store");
  return createSecureCookieStore({
    getItem: (key) => SecureStore.getItemAsync(key),
    setItem: (key, value) => SecureStore.setItemAsync(key, value),
    deleteItem: (key) => SecureStore.deleteItemAsync(key),
  });
}
