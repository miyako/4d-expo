export type AppLifecycleState = "background" | "foreground" | "inactive" | "unknown";

export interface LifecycleMonitor {
  subscribe(listener: (state: AppLifecycleState) => void): () => void;
}

/**
 * AppState subscription without a top-level react-native import. The module is
 * loaded dynamically so the adapter degrades gracefully in non-RN runtimes.
 */
export function createLifecycleMonitor(): LifecycleMonitor {
  return {
    subscribe(listener) {
      let subscription: { remove(): void } | null = null;
      let cancelled = false;
      void import("react-native")
        .then((RN) => {
          if (cancelled) return;
          const map = (value: unknown): AppLifecycleState => {
            if (value === "active") return "foreground";
            if (value === "background") return "background";
            if (value === "inactive") return "inactive";
            return "unknown";
          };
          listener(map(RN.AppState.currentState));
          subscription = RN.AppState.addEventListener("change", (next) => listener(map(next)));
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
        subscription?.remove();
      };
    },
  };
}
