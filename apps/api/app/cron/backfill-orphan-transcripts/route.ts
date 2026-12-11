import { log } from "@repo/observability/log";
import { transcriptBackfillService } from "@/app/desktop/transcripts/backfill-service";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { scheduleLogFlush, scheduleLogFlushAfter } from "@/lib/route-utils";
import { buildCorrelationId, notifySlack } from "@/lib/slack-notifier";

export const GET = async (request: Request): Promise<Response> => {
  const denied = validateCronSecret(request, "[backfill-orphan-transcripts]");
  if (denied) {
    return denied;
  }

  const result = await transcriptBackfillService.runBackfill();

  log.info(`[backfill-orphan-transcripts] ${result.summary}`, {
    linked: result.linked,
    unresolved: result.unresolved,
    staleParent: result.staleParent,
    exitCode: result.exitCode,
  });

  if (result.exitCode !== 0) {
    scheduleLogFlushAfter(
      notifySlack({
        route: "backfill-orphan-transcripts:daily",
        message: result.summary,
        correlationId: buildCorrelationId(),
      }).catch(() => {})
    );

    return new Response(`ERROR: ${result.summary}`, { status: 500 });
  }

  scheduleLogFlush();

  return new Response(`OK: ${result.summary}`, { status: 200 });
};
