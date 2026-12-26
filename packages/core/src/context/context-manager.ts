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
  load?(): Promise<FourDAppContext>;
  current(): FourDAppContext;
  update(patch: Partial<FourDAppContext>): Promise<FourDAppContext>;
  setUser(user: { id: string; username?: string; privilege?: string }): Promise<void>;
  clearUser(): Promise<void>;
  setTenant(tenantId?: string): Promise<void>;
  setLocale(locale: string, timezone?: string): Promise<void>;
  subscribe(listener: (context: FourDAppContext) => void): () => void;
}

export interface ContextManagerOptions {
  applicationId: string;
  serverId: string;
  store?: ContextStore;
  initial?: Partial<FourDAppContext>;
}

export class DefaultContextManager implements ContextManager {
  private context: FourDAppContext;
  private readonly listeners = new Set<(context: FourDAppContext) => void>();
  private readonly store?: ContextStore;
  private readonly namespace: string;

  constructor(options: ContextManagerOptions) {
    this.store = options.store;
    this.namespace = options.applicationId;
    this.context = {
      ...options.initial,
      applicationId: options.applicationId,
      serverId: options.serverId,
      metadata: Object.freeze({ ...(options.initial?.metadata ?? {}) }),
    };
  }

  async load(): Promise<FourDAppContext> {
    if (!this.store) return this.context;
    const stored = await this.store.load(this.namespace);
    if (stored && stored.applicationId === this.context.applicationId) {
      // Server identity is authoritative for the current configuration.
      this.context = {
        ...this.context,
        ...stored,
        applicationId: this.context.applicationId,
        serverId: this.context.serverId,
        metadata: Object.freeze({ ...stored.metadata }),
      };
      this.emit();
    }
    return this.context;
  }

  current(): FourDAppContext {
    return this.context;
  }

  async update(patch: Partial<FourDAppContext>): Promise<FourDAppContext> {
    const next: FourDAppContext = {
      ...this.context,
      ...patch,
      applicationId: this.context.applicationId,
      serverId: this.context.serverId,
      metadata: Object.freeze({ ...(patch.metadata ?? this.context.metadata) }),
    };
    // Exact optional property semantics: remove keys explicitly set to undefined.
    for (const key of Object.keys(patch) as (keyof FourDAppContext)[]) {
      if (patch[key] === undefined) {
        delete (next as unknown as Record<string, unknown>)[key];
      }
    }
    this.context = next;
    if (this.store) await this.store.save(this.namespace, next);
    this.emit();
    return next;
  }

  async setUser(user: { id: string; username?: string; privilege?: string }): Promise<void> {
    await this.update({
      userId: user.id,
      username: user.username,
      privilege: user.privilege,
    });
  }

  async clearUser(): Promise<void> {
    await this.update({
      userId: undefined,
      username: undefined,
      privilege: undefined,
      roles: undefined,
    });
  }

  async setTenant(tenantId?: string): Promise<void> {
    await this.update({ tenantId });
  }

  async setLocale(locale: string, timezone?: string): Promise<void> {
    await this.update({ locale, timezone });
  }

  subscribe(listener: (context: FourDAppContext) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener(this.context);
      } catch {
        // ignore listener errors
      }
    }
  }
}

/**
 * Scope key used by cache/outbox layers. User and tenant are explicit and
 * default to a non-null sentinel so storage layers never rely on SQL NULL
 * uniqueness semantics.
 */
export function scopeKeyFromContext(context: FourDAppContext): {
  applicationId: string;
  serverId: string;
  userId: string;
  tenantId: string;
} {
  return {
    applicationId: context.applicationId,
    serverId: context.serverId,
    userId: context.userId ?? "",
    tenantId: context.tenantId ?? "",
  };
}
