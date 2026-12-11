import "server-only";

import { AuthErrorCode } from "@repo/api/src/types/auth-error";
import { ORG_IDENTITY_HEADER } from "@repo/api/src/types/headers";
import { log } from "@repo/observability/log";
import { clerkService } from "@/lib/auth/clerk-service";

const MAX_LOGGED_HEADER_ORG_ID_LENGTH = 64;

type OrgHeaderResult =
  | { kind: "session"; clerkOrgId: string; orgRole?: string }
  | { kind: "header"; clerkOrgId: string; orgRole: string }
  | { kind: "forbidden" }
  | { kind: "unverifiable" };

export async function resolveOrgHeader(
  request: Request,
  clerkUserId: string,
  sessionClerkOrgId: string,
  sessionOrgRole?: string
): Promise<OrgHeaderResult> {
  const headerOrgId = request.headers.get(ORG_IDENTITY_HEADER);

  if (!headerOrgId || headerOrgId === sessionClerkOrgId) {
    return {
      kind: "session",
      clerkOrgId: sessionClerkOrgId,
      orgRole: sessionOrgRole,
    };
  }

  try {
    const role = await clerkService.getOrganizationMembershipRole(
      headerOrgId,
      clerkUserId
    );
    if (!role) {
      return { kind: "forbidden" };
    }
    return { kind: "header", clerkOrgId: headerOrgId, orgRole: role };
  } catch (error) {
    log.error("Org header verification failed", {
      error,
      code: AuthErrorCode.OrgUnverifiable,
      clerkUserId,
      headerOrgId: headerOrgId.slice(0, MAX_LOGGED_HEADER_ORG_ID_LENGTH),
    });
    return { kind: "unverifiable" };
  }
}
