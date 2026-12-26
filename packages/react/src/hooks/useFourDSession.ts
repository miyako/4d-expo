import type { LoginCredentials, SessionState } from "@4d/core";
import { useCallback, useEffect, useState } from "react";
import { useFourD } from "./useFourD.js";

export interface FourDSessionHook {
  state: SessionState;
  login(credentials: LoginCredentials): Promise<void>;
  logout(): Promise<void>;
}

export function useFourDSession(): FourDSessionHook {
  const client = useFourD();
  const session = client.session;
  const [state, setState] = useState<SessionState>(() => session.state());
  useEffect(() => {
    let active = true;
    const update = () => {
      if (active) setState(session.state());
    };
    update();
    const unsubscribe = session.subscribe(update);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [session]);
  const login = useCallback(
    async (credentials: LoginCredentials) => {
      await session.login(credentials);
    },
    [session],
  );
  const logout = useCallback(async () => {
    await session.logout();
  }, [session]);
  return { state, login, logout };
}
