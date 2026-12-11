import type { InternalAuthVariables } from "@repo/http-service/internal-auth";
import { log } from "@repo/observability/log";
import type { MiddlewareHandler } from "hono";
import { DocSyncCount, emitDocSyncMetric } from "../telemetry/metrics";

export const InternalCommandLabel = {
  Clear: "clear",
  ReadCommentAnchors: "read_comment_anchors",
  PlaceCommentAnchors: "place_comment_anchors",
  RenameCommentAnchors: "rename_comment_anchors",
  RemoveCommentAnchors: "remove_comment_anchors",
  ReadText: "read_text",
  Delete: "delete",
  SeedVersion: "seed_version",
  FirstOpenSeed: "first_open_seed",
  SeedIfNeverStored: "seed_if_never_stored",
  Revoke: "revoke",
  Disconnect: "disconnect",
  Owners: "owners",
  Unrouted: "unrouted",
} as const;
export type InternalCommandLabel =
  (typeof InternalCommandLabel)[keyof typeof InternalCommandLabel];

export const DOC_SYNC_INTERNAL_COMMAND_FAILED_EVENT =
  "doc_sync.internal_command_failed";

export type InternalCommandEnv = {
  Variables: { internalCommand: InternalCommandLabel | undefined } & Pick<
    InternalAuthVariables,
    "internalStsRejection"
  >;
};

export function commandLabel(
  label: InternalCommandLabel
): MiddlewareHandler<InternalCommandEnv> {
  return async (c, next) => {
    c.set("internalCommand", label);
    await next();
  };
}

export function recordInternalCommandOutcome(): MiddlewareHandler<InternalCommandEnv> {
  return async (c, next) => {
    await next();
    const { status } = c.res;
    const stsRejection = c.get("internalStsRejection");
    if (stsRejection !== undefined) {
      log.warn("Doc sync internal STS presign refused", {
        event: DOC_SYNC_INTERNAL_STS_REFUSED_EVENT,
        reason: stsRejection,
        status,
      });
    }
    if (status < HTTP_SERVER_ERROR_FLOOR) {
      return;
    }
    const command = c.get("internalCommand") ?? InternalCommandLabel.Unrouted;
    emitDocSyncMetric({
      metric: DocSyncCount.InternalCommandFailures,
      count: 1,
      command,
      httpStatus: status,
    });
    log.error("Doc sync internal command failed", {
      event: DOC_SYNC_INTERNAL_COMMAND_FAILED_EVENT,
      command,
      status,
    });
  };
}

const HTTP_SERVER_ERROR_FLOOR = 500;

export const DOC_SYNC_INTERNAL_STS_REFUSED_EVENT =
  "doc_sync.internal_sts_refused";
