import type { FourDAppContext } from "@4d/core";
import { useCallback, useEffect, useState } from "react";
import { useFourD } from "./useFourD.js";

export interface FourDContextHook {
  context: FourDAppContext;
  update(patch: Partial<FourDAppContext>): Promise<void>;
}

export function useFourDContext(): FourDContextHook {
  const client = useFourD();
  const manager = client.context;
  const [context, setContext] = useState<FourDAppContext>(() => manager.current());
  useEffect(() => {
    let active = true;
    const update = () => {
      if (active) setContext(manager.current());
    };
    update();
    const unsubscribe = manager.subscribe(update);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [manager]);
  const update = useCallback(
    async (patch: Partial<FourDAppContext>) => {
      await manager.update(patch);
    },
    [manager],
  );
  return { context, update };
}
