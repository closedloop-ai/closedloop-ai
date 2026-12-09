import { log } from "@repo/observability/log";
import { sessionRetentionService } from "@/app/agent-sessions/retention-service";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { scheduleLogFlush, scheduleLogFlushAfter } from "@/lib/route-utils";
import { buildCorrelationId, notifySlack } from "@/lib/slack-notifier";

export const GET = async (request: Request): Promise<Response> => {
  const denied = validateCronSecret(request, "[cleanup-expired-sessions]");
  if (denied) {
    return denied;
  }

  const result = await sessionRetentionService.runRetentionSweep();

  log.info(`[cleanup-expired-sessions] ${result.summary}`, {
    deleted: result.deleted,
    retentionDays: result.retentionDays,
    cutoff: result.cutoff,
    exitCode: result.exitCode,
  });

  if (result.exitCode !== 0) {
    scheduleLogFlushAfter(
      notifySlack({
        route: "cleanup-expired-sessions:daily",
        message: result.summary,
        correlationId: buildCorrelationId(),
      }).catch(() => {})
    );

    return new Response(`ERROR: ${result.summary}`, { status: 500 });
  }

  scheduleLogFlush();

  return new Response(`OK: ${result.summary}`, { status: 200 });
};
