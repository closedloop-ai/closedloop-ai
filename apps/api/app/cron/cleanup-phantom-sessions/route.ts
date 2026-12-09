import { log } from "@repo/observability/log";
import { phantomRetentionService } from "@/app/agent-sessions/phantom-retention-service";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { scheduleLogFlush, scheduleLogFlushAfter } from "@/lib/route-utils";
import { buildCorrelationId, notifySlack } from "@/lib/slack-notifier";

export const GET = async (request: Request): Promise<Response> => {
  const denied = validateCronSecret(request, "[cleanup-phantom-sessions]");
  if (denied) {
    return denied;
  }

  const result = await phantomRetentionService.runPhantomSweep();

  log.info(`[cleanup-phantom-sessions] ${result.summary}`, {
    deleted: result.deleted,
    spared: result.spared,
    deletedSessionIds: result.deletedSessionIds,
    deletedSessionIdsComplete: result.deletedSessionIdsComplete,
    cutoff: result.cutoff,
    exitCode: result.exitCode,
  });

  if (result.exitCode !== 0) {
    scheduleLogFlushAfter(
      notifySlack({
        route: "cleanup-phantom-sessions:daily",
        message: result.summary,
        correlationId: buildCorrelationId(),
      }).catch(() => {})
    );

    return new Response(`ERROR: ${result.summary}`, { status: 500 });
  }

  scheduleLogFlush();

  return new Response(`OK: ${result.summary}`, { status: 200 });
};
