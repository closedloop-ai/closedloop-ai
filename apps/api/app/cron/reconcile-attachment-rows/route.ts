import { log } from "@repo/observability/log";
import { attachmentRowReconcileService } from "@/app/documents/attachment-row-reconcile-service";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { scheduleLogFlush, scheduleLogFlushAfter } from "@/lib/route-utils";
import { buildCorrelationId, notifySlack } from "@/lib/slack-notifier";

export const maxDuration = 300;

export const GET = async (request: Request): Promise<Response> => {
  const denied = validateCronSecret(request, "[reconcile-attachment-rows]");
  if (denied) {
    return denied;
  }

  const apply = new URL(request.url).searchParams.get("apply") === "1";

  const result = await attachmentRowReconcileService.runRowReconcileSweep({
    apply,
  });

  log.info(`[reconcile-attachment-rows] ${result.summary}`, {
    scanned: result.scanned,
    newlyAbsent: result.newlyAbsent,
    orphansConfirmed: result.orphansConfirmed,
    orphansDeleted: result.orphansDeleted,
    recovered: result.recovered,
    ambiguous: result.ambiguous,
    truncated: result.truncated,
    dryRun: result.dryRun,
    exitCode: result.exitCode,
  });

  if (result.exitCode !== 0) {
    scheduleLogFlushAfter(
      notifySlack({
        route: "reconcile-attachment-rows:daily",
        message: result.summary,
        correlationId: buildCorrelationId(),
        title: "Attachment row reconcile failure",
      }).catch(() => {})
    );

    return new Response(`ERROR: ${result.summary}`, { status: 500 });
  }

  scheduleLogFlush();

  return new Response(`OK: ${result.summary}`, { status: 200 });
};
