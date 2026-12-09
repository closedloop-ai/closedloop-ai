import { ServerResponse } from "node:http";
import { Duplex } from "node:stream";
import { SkipFurtherHooksError } from "@hocuspocus/common";
import type { Extension, HookName } from "@hocuspocus/server";
import { log } from "@repo/observability/log";
import { z } from "zod";
import { errorCode } from "../storage/error-code";
import { DocSyncCount, emitDocSyncMetric } from "../telemetry/metrics";

export const HookFailurePolicy = {
  Contain: "contain",
  Propagate: "propagate",
  Answer: "answer",
} as const;
export type HookFailurePolicy =
  (typeof HookFailurePolicy)[keyof typeof HookFailurePolicy];

export const HOOK_FAILURE_POLICY: Record<HookName, HookFailurePolicy> = {
  onListen: HookFailurePolicy.Propagate,
  onConnect: HookFailurePolicy.Propagate,
  onAuthenticate: HookFailurePolicy.Propagate,
  onTokenSync: HookFailurePolicy.Propagate,
  onCreateDocument: HookFailurePolicy.Propagate,
  onLoadDocument: HookFailurePolicy.Propagate,
  afterLoadDocument: HookFailurePolicy.Propagate,
  beforeHandleMessage: HookFailurePolicy.Propagate,
  beforeHandleAwareness: HookFailurePolicy.Propagate,
  beforeSync: HookFailurePolicy.Propagate,
  onStoreDocument: HookFailurePolicy.Propagate,
  onRequest: HookFailurePolicy.Answer,
  onUpgrade: HookFailurePolicy.Answer,
  onConfigure: HookFailurePolicy.Contain,
  connected: HookFailurePolicy.Contain,
  afterHandleMessage: HookFailurePolicy.Contain,
  beforeBroadcastStateless: HookFailurePolicy.Contain,
  onStateless: HookFailurePolicy.Contain,
  onChange: HookFailurePolicy.Contain,
  afterStoreDocument: HookFailurePolicy.Contain,
  onAwarenessUpdate: HookFailurePolicy.Contain,
  onDisconnect: HookFailurePolicy.Contain,
  beforeUnloadDocument: HookFailurePolicy.Contain,
  afterUnloadDocument: HookFailurePolicy.Contain,
  onDestroy: HookFailurePolicy.Contain,
};

export const DOC_SYNC_HOOK_FAILED_EVENT = "doc_sync.hook_failed";

export const INTERNAL_ERROR_UPGRADE_RESPONSE =
  "HTTP/1.1 500 Internal Server Error\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";

export function guardExtension(
  extension: Extension,
  extensionName: string
): Extension {
  const guarded: Extension = { priority: extension.priority };
  for (const name of Object.keys(HOOK_FAILURE_POLICY).filter(isHookName)) {
    const hook = extension[name];
    if (typeof hook !== "function") {
      continue;
    }
    const policy = HOOK_FAILURE_POLICY[name];
    guarded[name] = async (payload: unknown): Promise<unknown> => {
      try {
        return await Reflect.apply(hook, extension, [payload]);
      } catch (error) {
        return handleHookFailure(error, {
          hook: name,
          policy,
          extensionName,
          payload,
        });
      }
    };
  }
  return guarded;
}

function isHookName(name: string): name is HookName {
  return Object.hasOwn(HOOK_FAILURE_POLICY, name);
}

type HookFailure = {
  hook: HookName;
  policy: HookFailurePolicy;
  extensionName: string;
  payload: unknown;
};

function handleHookFailure(
  error: unknown,
  { hook, policy, extensionName, payload }: HookFailure
): Promise<undefined> {
  if (
    (error === undefined || error === null) &&
    policy !== HookFailurePolicy.Contain
  ) {
    return Promise.reject(error);
  }
  if (
    policy === HookFailurePolicy.Propagate &&
    (error instanceof SkipFurtherHooksError ||
      refusalSchema.safeParse(error).success)
  ) {
    return Promise.reject(error);
  }
  const documentName = documentNameSchema.safeParse(payload).data?.documentName;
  log.error("Doc sync hook failed", {
    event: DOC_SYNC_HOOK_FAILED_EVENT,
    hook,
    extension: extensionName,
    ...(documentName === undefined ? {} : { documentName }),
    code: errorCode(error),
    policy,
  });
  emitDocSyncMetric({ metric: DocSyncCount.HookErrors, count: 1, hook });
  if (policy === HookFailurePolicy.Contain) {
    return Promise.resolve(undefined);
  }
  if (policy === HookFailurePolicy.Answer) {
    answerInternalError(payload);
    return Promise.reject();
  }
  return Promise.reject(error);
}

const refusalSchema = z.object({ reason: z.string() });
const documentNameSchema = z.object({ documentName: z.string() });
const requestPayloadSchema = z.object({
  response: z.instanceof(ServerResponse),
});
const upgradePayloadSchema = z.object({ socket: z.instanceof(Duplex) });

function answerInternalError(payload: unknown): void {
  const request = requestPayloadSchema.safeParse(payload);
  if (request.success) {
    const { response } = request.data;
    if (response.writableEnded) {
      return;
    }
    if (response.headersSent) {
      response.destroy();
      return;
    }
    response.writeHead(HTTP_INTERNAL_SERVER_ERROR, { "content-length": "0" });
    response.end();
    return;
  }
  const upgrade = upgradePayloadSchema.safeParse(payload);
  if (upgrade.success) {
    upgrade.data.socket.end(INTERNAL_ERROR_UPGRADE_RESPONSE);
  }
}

const HTTP_INTERNAL_SERVER_ERROR = 500;
