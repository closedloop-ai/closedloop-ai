import type { ApiResult } from "@repo/api/src/types/common";
import type { NextResponse } from "next/server";
import {
  forbiddenResponse,
  serviceUnavailableResponse,
} from "@/lib/route-utils";

export const OrgAdminDenialReason = {
  NotAdmin: "not_admin",
  ProviderError: "provider_error",
} as const;
export type OrgAdminDenialReason =
  (typeof OrgAdminDenialReason)[keyof typeof OrgAdminDenialReason];

export const OrgAdminGateErrorCode = {
  RoleUnresolved: "role_unresolved",
} as const;
export type OrgAdminGateErrorCode =
  (typeof OrgAdminGateErrorCode)[keyof typeof OrgAdminGateErrorCode];

export const ROLE_UNRESOLVED_MESSAGE =
  "Couldn't check your organization role. Try again.";

export function orgAdminDenialResponse(
  reason: OrgAdminDenialReason
): NextResponse<ApiResult<never>> {
  return ORG_ADMIN_DENIAL_RESPONSES[reason]();
}

const ORG_ADMIN_DENIAL_RESPONSES: Record<
  OrgAdminDenialReason,
  () => NextResponse<ApiResult<never>>
> = {
  [OrgAdminDenialReason.NotAdmin]: () => forbiddenResponse(),
  [OrgAdminDenialReason.ProviderError]: () =>
    serviceUnavailableResponse(ROLE_UNRESOLVED_MESSAGE, {
      code: OrgAdminGateErrorCode.RoleUnresolved,
    }),
};

export function roleUnresolvedResponse(): NextResponse<ApiResult<never>> {
  return ORG_ADMIN_DENIAL_RESPONSES[OrgAdminDenialReason.ProviderError]();
}
