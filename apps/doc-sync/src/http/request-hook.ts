import type { onRequestPayload } from "@hocuspocus/server";
import {
  createNodeRequestListener,
  type NodeBindings,
} from "@repo/http-service/node-listener";
import { stripDocSyncOwnerInternalPrefix } from "@repo/realtime-contract/doc-sync-internal";
import type { Hono } from "hono";

export function honoRequestHook(
  app: Hono<{ Bindings: NodeBindings }>,
  options: { stripOwnerPrefix?: boolean } = {}
): (payload: Pick<onRequestPayload, "request" | "response">) => Promise<void> {
  const listener = createNodeRequestListener(app, {
    faultEvent: DOC_SYNC_HTTP_REQUEST_FAULT_EVENT,
    hostname: "localhost",
  });
  return ({ request, response }) => {
    if (options.stripOwnerPrefix && request.url !== undefined) {
      request.url = stripDocSyncOwnerInternalPrefix(request.url);
    }
    return listener(request, response).then(() => Promise.reject());
  };
}

export const DOC_SYNC_HTTP_REQUEST_FAULT_EVENT = "doc_sync.http_request_fault";
