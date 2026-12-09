import type { Extension } from "@hocuspocus/server";
import { createStsCallerIdentitySigner } from "@repo/http-service/sts-caller-identity";
import { log } from "@repo/observability/log";
import { DOC_SYNC_CALLBACK_AUDIENCE } from "@repo/realtime-contract/doc-sync-internal";
import { StsCallerHeader } from "@repo/realtime-contract/sts-caller";
import type { DocSyncCallbackConfig } from "../env";
import type { DocumentStorage } from "../storage/document-storage";
import { type CallbackSigner, createCallbackSender } from "./callback-sender";
import { changeCallbackExtension } from "./change-callback-extension";
import { createChangeCallbackQueue } from "./change-callback-queue";
import { createChangeLedger } from "./change-ledger";

export const DOC_SYNC_CALLBACKS_NOT_CONFIGURED_EVENT =
  "doc_sync.callbacks_not_configured";

export function changeCallbacksFor(
  config: DocSyncCallbackConfig | undefined,
  {
    isDeleted,
    sign,
  }: { isDeleted: DocumentStorage["isDeleted"]; sign?: CallbackSigner }
):
  | { extension: Extension; flush: (deadlineMs: number) => Promise<void> }
  | undefined {
  if (config === undefined) {
    log.warn(
      "Doc sync change callbacks are off: DOC_SYNC_CALLBACK_URL is unset",
      {
        event: DOC_SYNC_CALLBACKS_NOT_CONFIGURED_EVENT,
      }
    );
    return;
  }
  const queue = createChangeCallbackQueue({
    send: createCallbackSender({
      url: config.url,
      sign: sign ?? stsCallbackSigner(config.region),
    }),
  });
  return {
    extension: changeCallbackExtension({
      ledger: createChangeLedger(),
      queue,
      isDeleted,
    }),
    flush: (deadlineMs) => queue.flush(deadlineMs),
  };
}

export function stsCallbackSigner(region: string): CallbackSigner {
  const sign = createStsCallerIdentitySigner({ region });
  return (bodySha256) =>
    sign({
      [StsCallerHeader.Audience]: DOC_SYNC_CALLBACK_AUDIENCE,
      [StsCallerHeader.BodySha256]: bodySha256,
    });
}
