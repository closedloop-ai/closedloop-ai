import { AsyncLocalStorage } from "node:async_hooks";
import type { OperationReceipt } from "@repo/api/src/types/attribution-evidence.js";
import { asRecord } from "./tools/tool-utils.js";

export type ToolCallContext = {
  requestId: string | number;
  clientCallId?: string;
  requestFingerprint?: Promise<string | undefined>;
  operationReceipt?: OperationReceipt;
};

const storage = new AsyncLocalStorage<ToolCallContext>();

export function runInToolCallContext<T>(
  context: ToolCallContext,
  fn: () => T
): T {
  return storage.run(context, fn);
}

export function currentToolCallContext(): ToolCallContext | undefined {
  return storage.getStore();
}

const OPAQUE_KEY = /^[A-Za-z0-9_.:-]{1,128}$/;

export function readClientCallId(meta: unknown): string | undefined {
  const record = asRecord(meta);
  for (const key of ["claudecode/toolUseId", "callId"]) {
    const value = record[key];
    if (typeof value === "string" && OPAQUE_KEY.test(value)) {
      return value;
    }
  }
  return undefined;
}
