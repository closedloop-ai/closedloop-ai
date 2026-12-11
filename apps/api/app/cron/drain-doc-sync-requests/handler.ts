import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import {
  DocSyncDrainOutcome,
  type DocSyncDrainSummary,
} from "@/app/doc-sync/outbox/drain-outcome";
import { drainDueDocSyncRequests } from "@/app/doc-sync/outbox/request-drain";
import { emitDocSyncRequestGauges } from "@/app/doc-sync/outbox/request-gauge";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { scheduleLogFlush } from "@/lib/route-utils";
import { DOC_SYNC_REQUEST_DRAINS } from "./drains";

const LOG_PREFIX = "[drain-doc-sync-requests]";

export function createDrainDocSyncRequestsCronHandler(
  options: { now?: () => number } = {}
) {
  const now = options.now ?? Date.now;
  return async (request: Request): Promise<Response> => {
    const denied = validateCronSecret(request, LOG_PREFIX);
    if (denied) {
      return denied;
    }
    const response = await drainResponse(now);
    await emitGauges();
    scheduleLogFlush();
    return response;
  };
}

export const DRAIN_DOC_SYNC_REQUESTS_DEADLINE_MS = 180_000;
const HTTP_INTERNAL_ERROR = 500;

async function drainResponse(now: () => number): Promise<Response> {
  try {
    const summary = await drainDueDocSyncRequests({
      deadline: now() + DRAIN_DOC_SYNC_REQUESTS_DEADLINE_MS,
      drains: DOC_SYNC_REQUEST_DRAINS,
      now,
    });
    const logSummary = hasDrainedAny(summary) ? log.info : log.debug;
    logSummary(`${LOG_PREFIX} drained doc-sync requests`, summary);
    return Response.json({ ok: true, summary });
  } catch (error) {
    log.error(`${LOG_PREFIX} drain failed`, { error: parseError(error) });
    return Response.json({ ok: false }, { status: HTTP_INTERNAL_ERROR });
  }
}

async function emitGauges(): Promise<void> {
  try {
    await emitDocSyncRequestGauges();
  } catch (error) {
    log.error(`${LOG_PREFIX} gauge read failed`, { error: parseError(error) });
  }
}

function hasDrainedAny(summary: DocSyncDrainSummary): boolean {
  return Object.values(DocSyncDrainOutcome).some(
    (outcome) => summary[outcome] > 0
  );
}
