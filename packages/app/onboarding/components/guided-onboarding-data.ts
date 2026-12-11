import type { GitHubConnectPromptAction } from "../../github/lib/github-connect-action";

export type OnboardingSourceDetection =
  | { status: "not-detected" }
  | {
      status: "detected";

      analyzed: number | null;

      analyzedWithheld?: boolean;
      found: number;
    };

export type OnboardingSessionSource = {
  detection: OnboardingSourceDetection;

  harness: string;

  label: string;
};

export const OnboardingAnalysisEstimateStatus = {
  Unknown: "unknown",

  Calculating: "calculating",

  Unavailable: "unavailable",
  Measured: "measured",

  Complete: "complete",
} as const;
export type OnboardingAnalysisEstimateStatus =
  (typeof OnboardingAnalysisEstimateStatus)[keyof typeof OnboardingAnalysisEstimateStatus];

export type OnboardingAnalysisEstimate =
  | { status: typeof OnboardingAnalysisEstimateStatus.Unknown }
  | { status: typeof OnboardingAnalysisEstimateStatus.Calculating }
  | { status: typeof OnboardingAnalysisEstimateStatus.Unavailable }
  | {
      status: typeof OnboardingAnalysisEstimateStatus.Measured;
      remainingMinutes: number;
    }
  | { status: typeof OnboardingAnalysisEstimateStatus.Complete };

export const OnboardingAnalysisProgressStatus = {
  Unknown: "unknown",

  Unavailable: "unavailable",
  Measured: "measured",
} as const;
export type OnboardingAnalysisProgressStatus =
  (typeof OnboardingAnalysisProgressStatus)[keyof typeof OnboardingAnalysisProgressStatus];

export const OnboardingProgressOperand = {
  AnalyzedSessions: "analyzed-sessions",
} as const;
export type OnboardingProgressOperand =
  (typeof OnboardingProgressOperand)[keyof typeof OnboardingProgressOperand];

export type OnboardingAnalysisProgress =
  | { status: typeof OnboardingAnalysisProgressStatus.Unknown }
  | {
      status: typeof OnboardingAnalysisProgressStatus.Unavailable;

      missing: OnboardingProgressOperand;
    }
  | {
      status: typeof OnboardingAnalysisProgressStatus.Measured;

      percent: number;
    };

export type OnboardingSessionDiscovery =
  | { status: "unknown" }
  | {
      status: "measured";
      estimate: OnboardingAnalysisEstimate;

      logBytes: number | null;

      sessionsAnalyzed: number | null;

      sessionsFound: number | null;

      sources: readonly OnboardingSessionSource[];
    };

export type OnboardingMemberPreview = {
  id: string;
  avatarUrl?: string;
  initials: string;
  name: string;
};

export type OnboardingOrganizationMembers =
  | { status: "unknown" }
  | {
      status: "known";
      count: number;
      preview: readonly OnboardingMemberPreview[];
    };

export const OnboardingInviteStatus = {
  Idle: "idle",
  Pending: "pending",
  Sent: "sent",
  Partial: "partial",
  AlreadyMember: "already-member",
  Failed: "failed",
} as const;
export type OnboardingInviteStatus =
  (typeof OnboardingInviteStatus)[keyof typeof OnboardingInviteStatus];

export type OnboardingInviteOutcome =
  | { status: typeof OnboardingInviteStatus.Idle }
  | { status: typeof OnboardingInviteStatus.Pending }
  | { status: typeof OnboardingInviteStatus.Sent; invited: number }
  | {
      status: typeof OnboardingInviteStatus.Partial;
      invited: number;
      alreadyMember: number;
      failed: number;
    }
  | {
      status: typeof OnboardingInviteStatus.AlreadyMember;
      alreadyMember: number;
    }
  | {
      status: typeof OnboardingInviteStatus.Failed;
      failed: number;
      message?: string;
    };

export type OnboardingAccount =
  | { status: "unknown" }
  | { status: "signed-in"; email: string };

export type OnboardingJoinableOrganization =
  | { status: "unknown" }
  | {
      status: "unavailable";

      lookupRetrying?: boolean;
    }
  | { status: "none" }
  | {
      status: "available";
      name: string;
      join?: OnboardingOrganizationJoin;

      partialLookupFailure?: boolean;

      lookupRetrying?: boolean;
    };

export const OnboardingJoinAuthority = {
  Invitation: "invitation",
  Membership: "membership",
} as const;
export type OnboardingJoinAuthority =
  (typeof OnboardingJoinAuthority)[keyof typeof OnboardingJoinAuthority];

export type OnboardingOrganizationJoin = {
  authority: OnboardingJoinAuthority;

  id: string;
};

/**
 * A pending invitation to an organization other than the active one, offered
 * beside the active organization on the Choose step (ISS-15004, PRD-856 R10.3).
 */
export type OnboardingPendingOrganizationInvitation = {
  join: OnboardingOrganizationJoin;
  name: string;
};

export const UNKNOWN_SESSION_DISCOVERY: OnboardingSessionDiscovery = {
  status: "unknown",
};

export const UNKNOWN_ANALYSIS_PROGRESS: OnboardingAnalysisProgress = {
  status: OnboardingAnalysisProgressStatus.Unknown,
};

export const UNKNOWN_ORGANIZATION_MEMBERS: OnboardingOrganizationMembers = {
  status: "unknown",
};

export const UNKNOWN_ACCOUNT: OnboardingAccount = { status: "unknown" };

export const IDLE_INVITE_OUTCOME: OnboardingInviteOutcome = {
  status: OnboardingInviteStatus.Idle,
};

export const UNKNOWN_JOINABLE_ORGANIZATION: OnboardingJoinableOrganization = {
  status: "unknown",
};

export const UNAVAILABLE_JOINABLE_ORGANIZATION: OnboardingJoinableOrganization =
  {
    status: "unavailable",
  };

export function getSourceProgressPercent(
  detection: OnboardingSourceDetection
): number | null {
  if (
    detection.status !== "detected" ||
    detection.analyzed === null ||
    detection.found <= 0 ||
    !analyzedCountFitsFound(detection.analyzed, detection.found)
  ) {
    return null;
  }
  return progressPercentFromRatio(detection.analyzed / detection.found);
}

export function analyzedCountFitsFound(
  analyzed: number,
  found: number
): boolean {
  return analyzed <= found;
}

export function progressPercentFromRatio(ratio: number): number {
  if (!Number.isFinite(ratio) || ratio <= 0) {
    return 0;
  }
  if (ratio >= 1) {
    return 100;
  }
  return Math.min(99, Math.max(1, Math.round(ratio * 100)));
}

export const OnboardingGitHubConnectionSource = {
  AccountProvider: "account_provider",
  Grant: "grant",
} as const;
export type OnboardingGitHubConnectionSource =
  (typeof OnboardingGitHubConnectionSource)[keyof typeof OnboardingGitHubConnectionSource];

export type OnboardingGitHubConnection =
  | { status: "unknown" }
  | { status: "connected"; source: OnboardingGitHubConnectionSource }
  | { status: "disconnected"; action: GitHubConnectPromptAction };

export const UNKNOWN_GITHUB_CONNECTION: OnboardingGitHubConnection = {
  status: "unknown",
};

export function onboardingAnalysisHasStarted(
  discovery: OnboardingSessionDiscovery,
  progress: OnboardingAnalysisProgress
): boolean {
  if (discovery.status === "measured") {
    return true;
  }
  if (progress.status === OnboardingAnalysisProgressStatus.Measured) {
    return progress.percent > 0;
  }
  return false;
}
