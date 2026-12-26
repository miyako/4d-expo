import type { FourDClient } from "@4d/core";
import { useFourDReactContext } from "../provider/provider.js";

export function useFourD(): FourDClient {
  return useFourDReactContext().client;
}
