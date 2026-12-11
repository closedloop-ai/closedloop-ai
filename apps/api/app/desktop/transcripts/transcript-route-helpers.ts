import type { ApiResult } from "@repo/api/src/types/common";
import { failure } from "@repo/api/src/types/common";
import { TranscriptForbiddenCode } from "@repo/api/src/types/desktop-transcripts";
import { NextResponse } from "next/server";
import { FIXED_WINDOW_RATE_LIMIT_RETRY_AFTER_SECONDS } from "@/lib/fixed-window-rate-limiter";
import {
  badRequestResponse,
  conflictResponse,
  forbiddenResponse,
} from "@/lib/route-utils";
import { TranscriptSyncErrorReason } from "./transcript-sync-error-reason";

const UPSTREAM_UNAVAILABLE_RETRY_AFTER_SECONDS = 60;

const UPSTREAM_NOT_CONFIGURED_RETRY_AFTER_SECONDS = 3600;

export function transcriptErrorResponse(
  reason: TranscriptSyncErrorReason
): NextResponse<ApiResult<never>> {
  // biome-ignore lint/style/useDefaultSwitchClause: the closed reason union is exhaustive; a default would hide contract growth.
  switch (reason) {
    case TranscriptSyncErrorReason.Forbidden:
      return forbiddenResponse({ code: TranscriptForbiddenCode.NotOwned });
    case TranscriptSyncErrorReason.RateLimited:
      return NextResponse.json(failure("Rate limited"), {
        status: 429,
        headers: {
          "Retry-After": String(FIXED_WINDOW_RATE_LIMIT_RETRY_AFTER_SECONDS),
        },
      });
    case TranscriptSyncErrorReason.InvalidRequest:
      return badRequestResponse("Invalid transcript sync request");
    case TranscriptSyncErrorReason.StaleUpload:
      return conflictResponse("Transcript upload is stale; re-plan required");
    case TranscriptSyncErrorReason.UpstreamUnavailable:
      return NextResponse.json(failure("Transcript service unavailable"), {
        status: 503,
        headers: {
          "Retry-After": String(UPSTREAM_UNAVAILABLE_RETRY_AFTER_SECONDS),
        },
      });
    case TranscriptSyncErrorReason.UpstreamNotConfigured:
      return NextResponse.json(failure("Transcript service unavailable"), {
        status: 503,
        headers: {
          "Retry-After": String(UPSTREAM_NOT_CONFIGURED_RETRY_AFTER_SECONDS),
        },
      });
  }
}
