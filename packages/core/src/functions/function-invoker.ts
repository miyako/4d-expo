import type { CoreRequester } from "../client/requester.js";
import { unwrapResult } from "../datastore/parse.js";
import type { FourDKey, FunctionInvoker } from "../types.js";

export class DefaultFunctionInvoker implements FunctionInvoker {
  private readonly requester: CoreRequester;

  constructor(requester: CoreRequester) {
    this.requester = requester;
  }

  private async invoke<R>(url: string, operation: string, args?: readonly unknown[]): Promise<R> {
    this.requester.assertFunctionAllowed(operation.split(".").pop() ?? operation);
    const response = await this.requester.request<unknown>("POST", url, {
      body: [...(args ?? [])],
      operation,
    });
    return unwrapResult<R>(response);
  }

  async dataClass<R = unknown>(
    dataClass: string,
    functionName: string,
    args?: readonly unknown[],
  ): Promise<R> {
    return this.invoke<R>(
      this.requester.uri.dataClassFunction(dataClass, functionName),
      `function:${dataClass}.${functionName}`,
      args,
    );
  }

  async entity<R = unknown>(
    dataClass: string,
    key: FourDKey,
    functionName: string,
    args?: readonly unknown[],
  ): Promise<R> {
    return this.invoke<R>(
      this.requester.uri.entityFunction(dataClass, key, functionName),
      `entityFunction:${dataClass}:${key}.${functionName}`,
      args,
    );
  }

  async datastore<R = unknown>(functionName: string, args?: readonly unknown[]): Promise<R> {
    return this.invoke<R>(
      this.requester.uri.catalogFunction(functionName),
      `datastoreFunction.${functionName}`,
      args,
    );
  }

  async singleton<R = unknown>(
    singletonName: string,
    functionName: string,
    args?: readonly unknown[],
  ): Promise<R> {
    return this.invoke<R>(
      this.requester.uri.singletonFunction(singletonName, functionName),
      `singletonFunction:${singletonName}.${functionName}`,
      args,
    );
  }
}
