export interface NetworkStatus {
  isConnected: boolean;
  isInternetReachable: boolean;
  type?: string;
}

export interface NetworkMonitor {
  current(): Promise<NetworkStatus>;
  subscribe(listener: (status: NetworkStatus) => void): () => void;
}

export function createNetworkMonitor(): NetworkMonitor {
  const listeners = new Set<(status: NetworkStatus) => void>();
  let subscription: { remove(): void } | null = null;

  function normalize(state: {
    isConnected?: boolean;
    isInternetReachable?: boolean;
    type?: string;
  }): NetworkStatus {
    const connected = state.isConnected ?? true;
    return {
      isConnected: connected,
      isInternetReachable: state.isInternetReachable ?? connected,
      type: state.type,
    };
  }

  return {
    async current() {
      try {
        const Network = await import("expo-network");
        return normalize(await Network.getNetworkStateAsync());
      } catch {
        return { isConnected: true, isInternetReachable: true };
      }
    },
    subscribe(listener) {
      listeners.add(listener);
      if (!subscription) {
        void import("expo-network")
          .then((Network) => {
            subscription = Network.addNetworkStateListener((state) => {
              const status = normalize(state);
              for (const l of [...listeners]) l(status);
            });
          })
          .catch(() => undefined);
      }
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && subscription) {
          subscription.remove();
          subscription = null;
        }
      };
    },
  };
}
