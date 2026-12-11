import {
  type InviteMemberResult,
  InviteMemberStatus,
  type InviteMembersResponse,
} from "@repo/api/src/types/onboarding";
import {
  type OnboardingInviteOutcome,
  OnboardingInviteStatus,
} from "../components/guided-onboarding-data";

export function foldInviteOutcome(
  response: InviteMembersResponse
): OnboardingInviteOutcome {
  const results = response.results ?? [];
  if (results.length === 0) {
    return {
      failed: 0,
      message: NO_OUTCOME_MESSAGE,
      status: OnboardingInviteStatus.Failed,
    };
  }

  const alreadyMember = countBy(results, InviteMemberStatus.AlreadyMember);
  const failed = countBy(results, InviteMemberStatus.Failed);
  const invited = countBy(results, InviteMemberStatus.Invited);

  const unaccounted = results.length - invited - alreadyMember - failed;
  const tallyDisagrees =
    Number.isFinite(response.invited) && response.invited !== invited;
  if (unaccounted > 0 || tallyDisagrees) {
    return {
      failed: 0,
      message: UNRECOGNIZED_OUTCOME_MESSAGE,
      status: OnboardingInviteStatus.Failed,
    };
  }

  if (invited > 0 && alreadyMember === 0 && failed === 0) {
    return { invited, status: OnboardingInviteStatus.Sent };
  }
  if (invited > 0) {
    return {
      alreadyMember,
      failed,
      invited,
      status: OnboardingInviteStatus.Partial,
    };
  }
  if (failed > 0) {
    return {
      failed,
      message: firstReason(results),
      status: OnboardingInviteStatus.Failed,
    };
  }
  if (alreadyMember > 0) {
    return { alreadyMember, status: OnboardingInviteStatus.AlreadyMember };
  }
  return {
    failed: 0,
    message: UNRECOGNIZED_OUTCOME_MESSAGE,
    status: OnboardingInviteStatus.Failed,
  };
}

export function failedInviteOutcome(message?: string): OnboardingInviteOutcome {
  return {
    status: OnboardingInviteStatus.Failed,
    failed: 0,
    message: message ?? GENERIC_FAILURE_MESSAGE,
  };
}

function countBy(
  results: readonly InviteMemberResult[],
  status: InviteMemberStatus
): number {
  return results.filter((result) => result.status === status).length;
}

function firstReason(results: readonly InviteMemberResult[]): string {
  const reason = results.find(
    (result) => result.status === InviteMemberStatus.Failed
  )?.reason;
  return reason ?? GENERIC_FAILURE_MESSAGE;
}

const NO_OUTCOME_MESSAGE = "No invitations were sent.";

const GENERIC_FAILURE_MESSAGE =
  "We couldn't send those invitations. Try again.";

const UNRECOGNIZED_OUTCOME_MESSAGE =
  "We couldn't confirm those invitations. Check your team list before retrying.";
