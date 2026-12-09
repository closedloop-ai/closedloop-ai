import { buildAcceptInvitationUrl } from "@repo/api/src/types/accept-invitation";
import {
  type InviteMemberResult,
  InviteMemberStatus,
  type InviteMembersResponse,
  OrgInviteRole,
} from "@repo/api/src/types/onboarding";
import { log } from "@repo/observability/log";
import { env } from "@/env";
import { clerkService } from "@/lib/auth/clerk-service";
import { onboardingService } from "../../onboarding/service";

const CLERK_DUPLICATE_INVITE_CODES = new Set([
  "duplicate_record",
  "organization_membership_exists",
  "already_a_member_in_organization",
]);

type ClerkErrorLike = {
  errors?: Array<{ code?: string; message?: string; longMessage?: string }>;
};

function extractClerkErrorCode(error: unknown): string | undefined {
  const clerkError = error as ClerkErrorLike;
  return clerkError?.errors?.[0]?.code;
}

function extractClerkErrorMessage(error: unknown): string | undefined {
  const clerkError = error as ClerkErrorLike;
  const first = clerkError?.errors?.[0];
  return first?.longMessage ?? first?.message;
}

export const invitationsService = {
  async inviteMembers(params: {
    organizationId: string;
    clerkOrgId: string;
    inviterClerkUserId: string;
    inviterUserId: string;
    emailAddresses: string[];
    role?: OrgInviteRole;
  }): Promise<InviteMembersResponse> {
    const role = params.role ?? OrgInviteRole.Member;
    const results: InviteMemberResult[] = [];

    for (const email of params.emailAddresses) {
      try {
        const invitation = await clerkService.createOrganizationInvitation({
          organizationId: params.clerkOrgId,
          emailAddress: email,
          role,
          inviterUserId: params.inviterClerkUserId,
          redirectUrl: buildAcceptInvitationUrl(
            env.NEXT_PUBLIC_APP_URL,
            params.clerkOrgId
          ),
        });
        results.push({
          email,
          invitationId: invitation.id,
          status: InviteMemberStatus.Invited,
        });
      } catch (error) {
        const code = extractClerkErrorCode(error);
        if (code && CLERK_DUPLICATE_INVITE_CODES.has(code)) {
          results.push({
            email,
            status: InviteMemberStatus.AlreadyMember,
            reason: "Email is already a member or has a pending invitation",
          });
          continue;
        }
        log.error("Failed to create Clerk organization invitation", {
          organizationId: params.organizationId,
          clerkOrgId: params.clerkOrgId,
          email,
          code,
          error,
        });
        results.push({
          email,
          status: InviteMemberStatus.Failed,
          reason:
            extractClerkErrorMessage(error) ?? "Failed to send invitation",
        });
      }
    }

    const invited = results.filter(
      (r) => r.status === InviteMemberStatus.Invited
    ).length;
    if (invited > 0) {
      await recordInvitesSent(params.organizationId);
      await recordUserInvitesSent(params.organizationId, params.inviterUserId);
    }
    return { invited, results };
  },
};

async function recordInvitesSent(organizationId: string): Promise<void> {
  try {
    await onboardingService.recordInvitesSent(organizationId);
  } catch (error) {
    log.error("Failed to record onboarding invites-sent marker", {
      organizationId,
      error,
    });
  }
}

async function recordUserInvitesSent(
  organizationId: string,
  userId: string
): Promise<void> {
  try {
    await onboardingService.recordUserInvitesSent(organizationId, userId);
  } catch (error) {
    log.error("Failed to record per-user onboarding invites-sent marker", {
      organizationId,
      userId,
      error,
    });
  }
}
