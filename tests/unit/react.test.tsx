import { describe, expect, it } from "vitest";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import type {
  FourDAppContext,
  FourDClient,
  QueryOptions,
  Selection,
  SessionState,
} from "@4d/core";
import {
  FourDProvider,
  useFourD,
  useFourDContext,
  useFourDMutation,
  useFourDQuery,
  useFourDSession,
  useFourDSync,
  type FourDQueryCacheAdapter,
  type QueryHookResult,
} from "@4d/react";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function selectionFor(name: string): Selection<{ name: string }> {
  return {
    entities: [{ __KEY: "1", __STAMP: 1, name }],
    count: 1,
    first: 0,
    sent: 1,
    raw: { __COUNT: 1 },
  };
}

interface FakeClient {
  client: FourDClient;
  setUser(userId: string): void;
  setStatus(status: SessionState["status"]): void;
  queries: Array<{ dataClass: string; options: QueryOptions }>;
  setQueryImpl(impl: (dataClass: string, options: QueryOptions) => Promise<Selection<object>>): void;
  loginCalls: number;
}

function fakeClient(initial: Partial<SessionState> = {}): FakeClient {
  const sessionListeners = new Set<(state: SessionState) => void>();
  const contextListeners = new Set<(context: FourDAppContext) => void>();
  let sessionState: SessionState = {
    status: "authenticated",
    serverId: "srv",
    userId: "u1",
    ...initial,
  };
  let appContext: FourDAppContext = {
    applicationId: "app",
    serverId: "srv",
    userId: "u1",
    tenantId: "t1",
    metadata: {},
  };
  let queryImpl: (dataClass: string, options: QueryOptions) => Promise<Selection<object>> =
    async () => selectionFor("A");
  const state: FakeClient = {
    queries: [],
    loginCalls: 0,
    setUser(userId) {
      sessionState = { ...sessionState, userId };
      appContext = { ...appContext, userId };
      for (const listener of sessionListeners) listener(sessionState);
      for (const listener of contextListeners) listener(appContext);
    },
    setStatus(status) {
      sessionState = { ...sessionState, status };
      for (const listener of sessionListeners) listener(sessionState);
    },
    setQueryImpl(impl) {
      queryImpl = impl;
    },
    client: undefined as unknown as FourDClient,
  };
  const client = {
    session: {
      state: () => sessionState,
      subscribe(listener: (state: SessionState) => void) {
        sessionListeners.add(listener);
        return () => sessionListeners.delete(listener);
      },
      async login() {
        state.loginCalls += 1;
        sessionState = { ...sessionState, status: "authenticated" };
        for (const listener of sessionListeners) listener(sessionState);
        return sessionState;
      },
      async logout() {
        sessionState = { ...sessionState, status: "signed-out" };
        for (const listener of sessionListeners) listener(sessionState);
      },
    },
    context: {
      current: () => appContext,
      subscribe(listener: (context: FourDAppContext) => void) {
        contextListeners.add(listener);
        return () => contextListeners.delete(listener);
      },
      async update(patch: Partial<FourDAppContext>) {
        appContext = { ...appContext, ...patch };
        for (const listener of contextListeners) listener(appContext);
      },
    },
    dataClass(name: string) {
      return {
        name,
        async query(options: QueryOptions) {
          state.queries.push({ dataClass: name, options });
          return queryImpl(name, options);
        },
      };
    },
  } as unknown as FourDClient;
  state.client = client;
  return state;
}

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

describe("React integration", () => {
  it("provides one client instance through the provider and hooks", async () => {
    const fake = fakeClient();
    const seen: FourDClient[] = [];
    function Probe() {
      seen.push(useFourD());
      const context = useFourDContext();
      return <text>{context.context.userId}</text>;
    }
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <FourDProvider client={fake.client}>
          <Probe />
        </FourDProvider>,
      );
    });
    await act(async () => {
      renderer.update(
        <FourDProvider client={fake.client}>
          <Probe />
        </FourDProvider>,
      );
    });
    expect(new Set(seen).size).toBe(1);
    expect(seen[0]).toBe(fake.client);
    expect(renderer.toJSON()).toBeDefined();
  });

  it("useFourDQuery fetches, exposes data, and isolates scopes via the query key", async () => {
    const fake = fakeClient();
    let latest: QueryHookResult<{ name: string }> | undefined;
    function Probe() {
      latest = useFourDQuery<{ name: string }>("Employees", {
        filter: "active = true",
        top: 10,
      });
      return <text>{latest.loading ? "loading" : (latest.data?.entities[0]?.name ?? "")}</text>;
    }
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <FourDProvider client={fake.client}>
          <Probe />
        </FourDProvider>,
      );
    });
    await flush();
    expect(latest?.loading).toBe(false);
    expect(latest?.data?.entities[0].name).toBe("A");
    expect(latest?.source).toBe("network");
    expect(fake.queries).toHaveLength(1);
    expect(fake.queries[0].options.filter).toBe("active = true");

    fake.setQueryImpl(async () => selectionFor("B"));
    await act(async () => {
      fake.setUser("u2");
    });
    await flush();
    expect(fake.queries).toHaveLength(2);
    expect(latest?.data?.entities[0].name).toBe("B");
    renderer.unmount();
  });

  it("cache-first avoids network calls and offline-only reports a typed miss", async () => {
    const fake = fakeClient();
    const cache: FourDQueryCacheAdapter = {
      async read<T extends object>(dataClass: string) {
        if (dataClass !== "Employees") return null;
        return {
          selection: selectionFor("Cached") as unknown as Selection<T>,
          fetchedAt: "2024-01-01T00:00:00.000Z",
        };
      },
      async write() {
        // no-op
      },
    };
    let latest: QueryHookResult<{ name: string }> | undefined;
    function Probe({ policy }: { policy: "cache-first" | "offline-only" }) {
      latest = useFourDQuery<{ name: string }>("Employees", { cachePolicy: policy });
      return null;
    }
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <FourDProvider client={fake.client} queryCache={cache}>
          <Probe policy="cache-first" />
        </FourDProvider>,
      );
    });
    await flush();
    expect(latest?.data?.entities[0].name).toBe("Cached");
    expect(latest?.source).toBe("cache");
    expect(fake.queries).toHaveLength(0);

    await act(async () => {
      renderer.update(
        <FourDProvider client={fake.client}>
          <Probe policy="offline-only" />
        </FourDProvider>,
      );
    });
    await flush();
    expect(latest?.offlineMiss).toBe(true);
    expect(latest?.error?.kind).toBe("not-found");
    expect(fake.queries).toHaveLength(0);
    renderer.unmount();
  });

  it("useFourDSession updates state and delegates login", async () => {
    const fake = fakeClient({ status: "needs-authentication" });
    let hook: ReturnType<typeof useFourDSession> | undefined;
    function Probe() {
      hook = useFourDSession();
      return <text>{hook.state.status}</text>;
    }
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <FourDProvider client={fake.client}>
          <Probe />
        </FourDProvider>,
      );
    });
    expect(hook?.state.status).toBe("needs-authentication");
    await act(async () => {
      await hook!.login({ username: "ada", password: "secret" });
    });
    expect(fake.loginCalls).toBe(1);
    expect(hook?.state.status).toBe("authenticated");
    renderer.unmount();
  });

  it("useFourDMutation exposes result and error state", async () => {
    const fake = fakeClient();
    let hook: ReturnType<typeof useFourDMutation<number, number>> | undefined;
    function Probe() {
      hook = useFourDMutation<number, number>(async (_client, value) => {
        if (value < 0) throw new Error("negative");
        return value * 2;
      });
      return null;
    }
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <FourDProvider client={fake.client}>
          <Probe />
        </FourDProvider>,
      );
    });
    await act(async () => {
      await hook!.mutateAsync(21);
    });
    expect(hook?.data).toBe(42);
    await act(async () => {
      await hook!.mutate(-1);
    });
    expect(hook?.error?.message).toBe("negative");
    expect(hook?.loading).toBe(false);
    renderer.unmount();
  });

  it("useFourDSync reports unavailable without an adapter and subscribes with one", async () => {
    const fake = fakeClient();
    let hook: ReturnType<typeof useFourDSync> | undefined;
    function Probe() {
      hook = useFourDSync();
      return <text>{hook.available ? "yes" : "no"}</text>;
    }
    let renderer!: ReactTestRenderer;
    await act(async () => {
      renderer = create(
        <FourDProvider client={fake.client}>
          <Probe />
        </FourDProvider>,
      );
    });
    expect(hook?.available).toBe(false);
    const listeners = new Set<
      (state: { syncing: boolean; pending: number; deltaSyncSupported: boolean }) => void
    >();
    let syncState = { syncing: false, pending: 2, deltaSyncSupported: false };
    const sync = {
      getState: () => syncState,
      subscribe(listener: (state: typeof syncState) => void) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async sync() {
        syncState = { ...syncState, syncing: false, pending: 0 };
        for (const listener of listeners) listener(syncState);
      },
    };
    await act(async () => {
      renderer.update(
        <FourDProvider client={fake.client} sync={sync}>
          <Probe />
        </FourDProvider>,
      );
    });
    expect(hook?.available).toBe(true);
    expect(hook?.pending).toBe(2);
    await act(async () => {
      await hook!.sync();
    });
    expect(hook?.pending).toBe(0);
    renderer.unmount();
  });
});
