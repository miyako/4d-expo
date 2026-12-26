import { FourDError } from "@4d/core";
import { useCallback, useEffect, useState } from "react";
import {
  useFourDReactContext,
  type FourDSyncStateShape,
} from "../provider/provider.js";

const EMPTY_STATE: FourDSyncStateShape = {
  syncing: false,
  pending: 0,
  deltaSyncSupported: false,
};

export interface FourDSyncHook extends FourDSyncStateShape {
  sync(): Promise<unknown>;
  available: boolean;
}

export function useFourDSync(): FourDSyncHook {
  const { sync } = useFourDReactContext();
  const [state, setState] = useState<FourDSyncStateShape>(() =>
    sync ? sync.getState() : EMPTY_STATE,
  );
  useEffect(() => {
    if (!sync) {
      setState(EMPTY_STATE);
      return;
    }
    setState(sync.getState());
    return sync.subscribe((next) => setState(next));
  }, [sync]);
  const run = useCallback(async () => {
    if (!sync) {
      throw new FourDError("unsupported", "No sync engine is configured on the provider");
    }
    return sync.sync();
  }, [sync]);
  return { ...state, sync: run, available: !!sync };
}
