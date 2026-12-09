import type { ApiResult } from "@repo/api/src/types/common";
import type { NextResponse } from "next/server";
import type { OrgAdminStatus } from "@/lib/auth/org-admin";
import { OrgAdminDenialReason } from "@/lib/auth/org-admin-denial";
import { forbiddenResponse } from "@/lib/route-utils";

export const ORG_ADMIN_ADMITTED: NextResponse<ApiResult<never>> | null = null;

export function orgAdminRefused(): NextResponse<ApiResult<never>> {
  return forbiddenResponse();
}

export const ORG_ADMIN_STATUS_NOT_ADMIN: OrgAdminStatus = {
  isAdmin: false,
  reason: OrgAdminDenialReason.NotAdmin,
};

export const ORG_ADMIN_STATUS_PROVIDER_ERROR: OrgAdminStatus = {
  isAdmin: false,
  reason: OrgAdminDenialReason.ProviderError,
};

export const ORG_ADMIN_STATUS_ADMIN: OrgAdminStatus = {
  isAdmin: true,
  reason: "admin",
};
