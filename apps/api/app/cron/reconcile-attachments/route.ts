import { log } from "@repo/observability/log";
import { attachmentReconcileService } from "@/app/documents/attachment-reconcile-service";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { scheduleLogFlush, scheduleLogFlushAfter } from "@/lib/route-utils";
import { buildCorrelationId, notifySlack } from "@/lib/slack-notifier";

export const maxDuration = 300;

export const GET = async (request: Request): Promise<Response> => {
  const denied = validateCronSecret(request, "[reconcile-attachments]");
  if (denied) {
    return denied;
  }

  const result = await attachmentReconcileService.runReconcileSweep();

  log.info(`[reconcile-attachments] ${result.summary}`, {
    scanned: result.scanned,
    orphansDeleted: result.orphansDeleted,
    exitCode: result.exitCode,
  });

  if (result.exitCode !== 0) {
    scheduleLogFlushAfter(
      notifySlack({
        route: "reconcile-attachments:daily",
        message: result.summary,
        correlationId: buildCorrelationId(),
      }).catch(() => {})
    );

    return new Response(`ERROR: ${result.summary}`, { status: 500 });
  }

  scheduleLogFlush();

  return new Response(`OK: ${result.summary}`, { status: 200 });
};
