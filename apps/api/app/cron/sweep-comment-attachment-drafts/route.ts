import { parseError } from "@repo/observability/error";
import { log } from "@repo/observability/log";
import { commentsService } from "@/app/comments/service";
import { validateCronSecret } from "@/lib/auth/cron-secret";
import { withRequestCompleted } from "@/lib/observability/with-request-completed";
import { scheduleLogFlush } from "@/lib/route-utils";

const LOG_PREFIX = "[sweep-comment-attachment-drafts]";

export const GET = withRequestCompleted(
  async (request: Request): Promise<Response> => {
    const denied = validateCronSecret(request, LOG_PREFIX);
    if (denied) {
      return denied;
    }
    try {
      const result =
        await commentsService.sweepExpiredCommentDraftAttachments();
      log.info(
        `${LOG_PREFIX} deleted ${result.deleted} draft(s) created before ${result.cutoff}`,
        result
      );
      scheduleLogFlush();
      return new Response(
        `OK: deleted ${result.deleted} draft(s) created before ${result.cutoff}`,
        { status: 200 }
      );
    } catch (error) {
      log.error(`${LOG_PREFIX} sweep failed`, { error: parseError(error) });
      scheduleLogFlush();
      return new Response("ERROR: comment attachment draft sweep failed", {
        status: 500,
      });
    }
  }
);
