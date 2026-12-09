import { timingSafeEqual } from "node:crypto";
import { log } from "@repo/observability/log";
import { cronInvocationAcceptedThrottle } from "@/lib/observability/cron-invocation-accepted-throttle";
import { cronSecretRejectionThrottle } from "@/lib/observability/cron-secret-rejection-throttle";
import { scheduleLogFlush } from "@/lib/route-utils";

export const validateCronSecret = (
  request: Request,
  logTag: string
): Response | null => {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    log.error(`${logTag} CRON_SECRET is not configured`);
    scheduleLogFlush();
    return new Response("Internal Server Error", { status: 500 });
  }

  const presentedHeader = request.headers.get("authorization");
  const authHeader = presentedHeader ?? "";
  const expected = `Bearer ${cronSecret}`;
  const authBuffer = Buffer.from(authHeader);
  const expectedBuffer = Buffer.from(expected);
  const isValid =
    authBuffer.length === expectedBuffer.length &&
    timingSafeEqual(authBuffer, expectedBuffer);
  if (!isValid) {
    const authorizationHeaderPresent = presentedHeader !== null;
    const decision = cronSecretRejectionThrottle.record(
      { route: logTag, authorizationHeaderPresent },
      Date.now()
    );
    if (decision.emit) {
      log.warn(CRON_SECRET_REJECTED_EVENT, {
        event: CRON_SECRET_REJECTED_EVENT,
        route: logTag,
        authorizationHeaderPresent,
        suppressedSincePreviousEmission: decision.flushedSuppressedCount,
      });
      scheduleLogFlush();
    }
    return new Response("Unauthorized", { status: 401 });
  }

  recordCronInvocationAccepted(logTag);
  return null;
};

const CRON_SECRET_REJECTED_EVENT = "cron_secret_rejected";

export const CRON_INVOCATION_ACCEPTED_EVENT = "cron_invocation_accepted";

function recordCronInvocationAccepted(logTag: string): void {
  const decision = cronInvocationAcceptedThrottle.record(
    { route: logTag },
    Date.now()
  );
  if (!decision.emit) {
    return;
  }
  log.info(CRON_INVOCATION_ACCEPTED_EVENT, {
    event: CRON_INVOCATION_ACCEPTED_EVENT,
    route: logTag,
    suppressedSincePreviousEmission: decision.flushedSuppressedCount,
  });
  scheduleLogFlush();
}
