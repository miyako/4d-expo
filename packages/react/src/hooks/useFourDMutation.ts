import { FourDError, isFourDError, type FourDClient } from "@4d/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { useFourD } from "./useFourD.js";

export type MutationOperation<TInput, TOutput> = (
  client: FourDClient,
  input: TInput,
) => Promise<TOutput>;

export interface MutationHookResult<TInput, TOutput> {
  mutate(input: TInput): Promise<void>;
  mutateAsync(input: TInput): Promise<TOutput>;
  data?: TOutput;
  error?: FourDError;
  loading: boolean;
  reset(): void;
}

export function useFourDMutation<TInput, TOutput>(
  operation: MutationOperation<TInput, TOutput>,
): MutationHookResult<TInput, TOutput> {
  const client = useFourD();
  const [data, setData] = useState<TOutput | undefined>(undefined);
  const [error, setError] = useState<FourDError | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const mutateAsync = useCallback(
    async (input: TInput): Promise<TOutput> => {
      setLoading(true);
      setError(undefined);
      try {
        const result = await operation(client, input);
        if (mounted.current) setData(result);
        return result;
      } catch (err) {
        const normalized = isFourDError(err)
          ? err
          : new FourDError("protocol", err instanceof Error ? err.message : String(err));
        if (mounted.current) setError(normalized);
        throw normalized;
      } finally {
        if (mounted.current) setLoading(false);
      }
    },
    [client, operation],
  );

  const mutate = useCallback(
    async (input: TInput) => {
      try {
        await mutateAsync(input);
      } catch {
        // Error is exposed through hook state.
      }
    },
    [mutateAsync],
  );

  const reset = useCallback(() => {
    setData(undefined);
    setError(undefined);
  }, []);

  return { mutate, mutateAsync, data, error, loading, reset };
}
