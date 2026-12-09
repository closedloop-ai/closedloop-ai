import "server-only";

import type { ApiResult } from "@repo/api/src/types/common";
import { OrganizationMembersErrorCode } from "@repo/api/src/types/organization-members";
import type { NextResponse } from "next/server";
import { isClerkNotFound } from "@/lib/auth/clerk-service";
import { errorResponse, notFoundResponse } from "@/lib/route-utils";

export const ClerkFailureKind = {
  NotFound: "not_found",
  ProviderUnavailable: OrganizationMembersErrorCode.ProviderUnavailable,
} as const;

export type ClerkFailureKind =
  (typeof ClerkFailureKind)[keyof typeof ClerkFailureKind];

export type ClerkOperationFailure = {
  code: ClerkFailureKind;
  cause: unknown;
};

export type FailureContext = {
  entity: string;
  message: string;
};

type ClerkFailureResponse = NextResponse<ApiResult<never>>;

const PROVIDER_UNAVAILABLE_STATUS = 503;

const FAILURE_RESPONSES: Record<
  ClerkFailureKind,
  (
    failure: ClerkOperationFailure,
    context: FailureContext
  ) => ClerkFailureResponse
> = {
  [ClerkFailureKind.NotFound]: (_failure, context) =>
    notFoundResponse(context.entity),
  [ClerkFailureKind.ProviderUnavailable]: (failure, context) =>
    errorResponse(context.message, failure.cause, PROVIDER_UNAVAILABLE_STATUS, {
      code: OrganizationMembersErrorCode.ProviderUnavailable,
    }),
};

export function toClerkOperationFailure(error: unknown): ClerkOperationFailure {
  return {
    code: isClerkNotFound(error)
      ? ClerkFailureKind.NotFound
      : ClerkFailureKind.ProviderUnavailable,
    cause: error,
  };
}

export function clerkFailureResponse(
  failure: ClerkOperationFailure,
  context: FailureContext
): ClerkFailureResponse {
  return FAILURE_RESPONSES[failure.code](failure, context);
}
