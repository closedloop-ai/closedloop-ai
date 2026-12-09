import type { DocSyncRequestKind } from "@repo/database";
import { log } from "@repo/observability/log";
import { DocSyncRequestSettlement } from "./request-queue";

export const DocSyncDrainOutcome = {
  Drained: "drained",
  Rescheduled: "rescheduled",
  Abandoned: "abandoned",
  StaleClaim: "stale_claim",
} as const;
export type DocSyncDrainOutcome =
  (typeof DocSyncDrainOutcome)[keyof typeof DocSyncDrainOutcome];

export type DocSyncDrainSummary = Record<DocSyncDrainOutcome, number> & {
  truncated: boolean;
};

export function settledAs(
  settlement: DocSyncRequestSettlement,
  outcome: DocSyncDrainOutcome
): DocSyncDrainOutcome {
  return settlement === DocSyncRequestSettlement.Settled
    ? outcome
    : DocSyncDrainOutcome.StaleClaim;
}

export function reportDocSyncRequestFailed(
  fields: {
    kind: DocSyncRequestKind;
    organizationId: string;
    attempts: number;
    code: string;
  } & Record<string, unknown>
): void {
  log.warn("Doc-sync request failed", {
    event: DOC_SYNC_REQUEST_FAILED_EVENT,
    ...fields,
  });
}

export const DOC_SYNC_REQUEST_FAILED_EVENT = "doc_sync.request_failed";
