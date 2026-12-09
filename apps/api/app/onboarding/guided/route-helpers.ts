import type { ApiResult } from "@repo/api/src/types/common";
import { conflictBody } from "@repo/api/src/types/common";
import {
  GUIDED_ONBOARDING_STALE_REVISION_ERROR,
  type GuidedOnboardingTransitionResponse,
} from "@repo/api/src/types/onboarding-guided";
import { NextResponse } from "next/server";

export function staleRevisionResponse(
  snapshot: GuidedOnboardingTransitionResponse
): NextResponse<ApiResult<never>> {
  return NextResponse.json(
    conflictBody(GUIDED_ONBOARDING_STALE_REVISION_ERROR, snapshot),
    { status: 409 }
  ) as NextResponse<ApiResult<never>>;
}
