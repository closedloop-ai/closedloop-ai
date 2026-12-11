import { log } from "@repo/observability/log";
import { pendingChunkSweepService } from "@/app/agent-sessions/pending-chunk-sweep-service";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { scheduleLogFlush, scheduleLogFlushAfter } from "@/lib/route-utils";
import { buildCorrelationId, notifySlack } from "@/lib/slack-notifier";

export const maxDuration = 300;
export const GET = async (request: Request): Promise<Response> => {
  const denied = validateCronSecret(request, "[sweep-orphaned-chunk-markers]");
  if (denied) {
    return denied;
  }

  const result = await pendingChunkSweepService.runPendingChunkSweep();

  log.info(`[sweep-orphaned-chunk-markers] ${result.summary}`, {
    cleared: result.cleared,
    skippedUnconfirmedAck: result.skippedUnconfirmedAck,
    ttlHours: result.ttlHours,
    cutoff: result.cutoff,
    exitCode: result.exitCode,
  });

  if (result.exitCode !== 0) {
    scheduleLogFlushAfter(
      notifySlack({
        route: "sweep-orphaned-chunk-markers:daily",
        message: result.summary,
        correlationId: buildCorrelationId(),
      }).catch(() => {})
    );

    return new Response(`ERROR: ${result.summary}`, { status: 500 });
  }

  scheduleLogFlush();

  return new Response(`OK: ${result.summary}`, { status: 200 });
};
