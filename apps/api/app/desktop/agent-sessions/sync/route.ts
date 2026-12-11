import {
  DesktopAgentSessionsAckReason,
  DesktopAgentSessionsSyncErrorCode,
  type DesktopAgentSessionsSyncResponse,
} from "@repo/api/src/types/agent-session";
import { DESKTOP_AGENT_SESSION_SYNC_REQUEST_MAX_BYTES } from "@repo/api/src/types/agent-session-sync-limits";
import { OperationKind } from "@repo/api/src/types/attribution-evidence";
import { Status } from "@repo/api/src/types/result";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import { DesktopAgentSessionsSyncError } from "@/lib/desktop-agent-sessions-errors";
import { FIXED_WINDOW_RATE_LIMIT_RETRY_AFTER_SECONDS } from "@/lib/fixed-window-rate-limiter";
import { withOperationReceipts } from "@/lib/operation-receipts/operation-receipt-recorder";
import {
  badRequestResponse,
  errorResponse,
  forbiddenResponse,
  successResponse,
} from "@/lib/route-utils";
import {
  rateLimitedResponse,
  readBoundedMaybeGzipJsonBody,
  requireComputeTargetId,
} from "../../route-helpers";
import { desktopAgentSessionsSyncService } from "./service";
import { sessionSyncReceiptWrite } from "./sync-receipt";

export const maxDuration = 60;

export const POST = withAnyAuth<
  DesktopAgentSessionsSyncResponse,
  "/desktop/agent-sessions/sync"
>(
  withOperationReceipts(
    OperationKind.DesktopSync,
    async ({ user, clerkUserId }, request, _params, receipts) => {
      const { computeTargetId, response: targetResponse } =
        requireComputeTargetId(request);
      if (targetResponse) {
        return targetResponse;
      }

      const { rawBody, response } = await readBoundedMaybeGzipJsonBody(
        request,
        DESKTOP_AGENT_SESSION_SYNC_REQUEST_MAX_BYTES
      );
      if (response) {
        return response;
      }

      try {
        const result = await desktopAgentSessionsSyncService.sync(
          {
            clerkUserId,
            computeTargetId,
            organizationId: user.organizationId,
            rawBody,
            userId: user.id,
          },
          receipts.whenRecording((tx, written) =>
            receipts.record(tx, sessionSyncReceiptWrite(written))
          )
        );

        if (result.ok) {
          return successResponse(result.value);
        }
        if (
          result.error.reason === DesktopAgentSessionsAckReason.ValidationFailed
        ) {
          return badRequestResponse("Invalid agent-session sync payload", {
            code: DesktopAgentSessionsSyncErrorCode.ValidationFailed,
            ...(result.error.detail
              ? { details: { reason: result.error.detail } }
              : {}),
          });
        }
        if (result.error.reason === Status.Forbidden) {
          return forbiddenResponse({
            code: DesktopAgentSessionsSyncErrorCode.TargetNotOwned,
          });
        }
        if (result.error.reason === DesktopAgentSessionsAckReason.RateLimited) {
          return rateLimitedResponse(
            DesktopAgentSessionsSyncErrorCode.RateLimited,
            FIXED_WINDOW_RATE_LIMIT_RETRY_AFTER_SECONDS
          );
        }
        return errorResponse(
          "Failed to sync agent session",
          new DesktopAgentSessionsSyncError(result.error.reason),
          500,
          { code: DesktopAgentSessionsSyncErrorCode.IngestionFailed }
        );
      } catch (error) {
        return errorResponse("Failed to sync agent session", error, 500, {
          code: DesktopAgentSessionsSyncErrorCode.InternalError,
        });
      }
    }
  )
);
