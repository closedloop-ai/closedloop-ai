/**
 * @file agent-session-sync-attempt-reporter.ts
 * @description ISS-7248 — the session lane's single seam for reporting ONE
 * failed sync attempt, and the budget reading that goes with it. Moved out of
 * the grandfathered `agent-session-sync-service.ts`.
 */
import type { SyncReason } from "@closedloop-ai/telemetry-contract/sync";
import { DesktopSyncBatchOutcome } from "../telemetry/app-otel-runtime.js";
import type { AgentSessionSyncServiceOptions } from "./agent-session-sync-service-options.js";
import {
  failureCountForReason,
  reportSessionMetadataAttemptFailure,
  type SyncFailureBudgets,
} from "./sync-failure-diagnostic.js";

export type SessionAttemptReporterDeps = {
  readOptions: () => Pick<
    AgentSessionSyncServiceOptions,
    "getSyncIdentity" | "onSyncBatchTelemetry"
  >;
  /** Read per call: the client-abort budget hands out a live view. */
  readBudgets: () => SyncFailureBudgets;
  writeDurableRecord: (line: string) => void;
};

export function createSessionAttemptReporter(deps: SessionAttemptReporterDeps) {
  /**
   * Highest consecutive-failure count these ids carry in the budget THIS reason
   * charges — not across every budget. Maxing across all of them reports a count
   * the current failure did not cause: a session holding an old
   * `ingestion_failed` charge would make an `unauthenticated` deferral (which
   * burns nothing) look like a retry.
   */
  const failureCountFor = (reason: SyncReason, ids: readonly string[]) =>
    failureCountForReason(reason, ids, deps.readBudgets());

  /**
   * ISS-7248: report ONE failed sync attempt — the durable local record plus the
   * `sync.batch` span — from the single seam every failure path goes through.
   *
   * Called strictly AFTER the reason fold, so the attempt number it reads is the
   * count including this failure. The ids reach only the DURABLE sink; the span
   * seam is fed a strict transport-health subset by `reportSyncAttemptFailure`,
   * so no session id can cross the wire from here.
   */
  const report = (
    // `deadLetteredThisAttempt` is derived from `outcome` below, so callers must
    // not have to supply it — only this wrapper holds DesktopSyncBatchOutcome as
    // a value, which is what keeps the diagnostic module's telemetry import
    // type-only.
    input: Omit<
      Parameters<typeof reportSessionMetadataAttemptFailure>[1],
      "deadLetteredThisAttempt"
    >
  ): void => {
    const options = deps.readOptions();
    reportSessionMetadataAttemptFailure(
      {
        emitTelemetry: options.onSyncBatchTelemetry,
        writeDurableRecord: deps.writeDurableRecord,
        getOrganizationId: () => options.getSyncIdentity?.()?.organizationId,
        failureCountFor,
      },
      {
        ...input,
        deadLetteredThisAttempt:
          input.outcome === DesktopSyncBatchOutcome.DeadLetter,
      }
    );
  };

  return { failureCountFor, report };
}
