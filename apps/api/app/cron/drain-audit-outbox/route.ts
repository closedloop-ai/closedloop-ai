import { log } from "@repo/observability/log";
import { drainAuditOutbox } from "@/app/audit/audit-emit-service";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { scheduleLogFlush } from "@/lib/route-utils";

export const GET = async (request: Request): Promise<Response> => {
  const denied = validateCronSecret(request, "[drain-audit-outbox]");
  if (denied) {
    return denied;
  }

  const summary = await drainAuditOutbox();
  log.info("[drain-audit-outbox] Drained audit outbox", summary);
  scheduleLogFlush();

  return Response.json({ ok: true, summary });
};
