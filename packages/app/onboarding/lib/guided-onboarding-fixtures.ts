import {
  AccountStatus,
  KnownFlag,
  type OnboardingContext,
  OnboardingHost,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import { GitHubConnectAction } from "../../github/lib/github-connect-action";
import {
  type OnboardingAccount,
  OnboardingAnalysisEstimateStatus,
  type OnboardingAnalysisProgress,
  OnboardingAnalysisProgressStatus,
  type OnboardingGitHubConnection,
  OnboardingGitHubConnectionSource,
  OnboardingJoinAuthority,
  type OnboardingJoinableOrganization,
  type OnboardingOrganizationMembers,
  type OnboardingSessionDiscovery,
  type OnboardingSessionSource,
} from "../components/guided-onboarding-data";
import type { DesktopOs } from "./desktop-platform-availability";

export type UnwiredOnboardingField =
  | "joinableOrganization.name"
  | "organizationName";

export type UnwiredOnboardingDatum = {
  surface: string;

  presentsAs: string;

  ownedBy: string;
};

export const UNWIRED_GUIDED_ONBOARDING_DATA: Record<
  UnwiredOnboardingField,
  UnwiredOnboardingDatum
> = {
  "joinableOrganization.name": {
    ownedBy: "ISS-8383",
    presentsAs:
      "an organization the visitor holds a Clerk INVITATION to but is not yet a member of; the membership half is fed by the active organization",
    surface: "choose-organization step",
  },
  organizationName: {
    ownedBy: "ISS-8383",
    presentsAs:
      "the company inferred from the visitor's email domain, pre-filling the new-organization form",
    surface: "create-organization step",
  },
};

export const FIXTURE_SESSION_DISCOVERY: OnboardingSessionDiscovery = {
  estimate: {
    remainingMinutes: 37,
    status: OnboardingAnalysisEstimateStatus.Measured,
  },
  logBytes: 2_576_980_378,
  sessionsAnalyzed: 261,
  sessionsFound: 270,
  sources: [
    {
      detection: { analyzed: 252, found: 252, status: "detected" },
      harness: "claude",
      label: "Claude Code",
    },
    {
      detection: { analyzed: 9, found: 18, status: "detected" },
      harness: "codex",
      label: "Codex",
    },
    {
      detection: { status: "not-detected" },
      harness: "cursor",
      label: "Cursor",
    },
  ],
  status: "measured",
};

export function measuredAnalysisProgress(
  percent: number
): OnboardingAnalysisProgress {
  return { percent, status: OnboardingAnalysisProgressStatus.Measured };
}

export const FIXTURE_ANALYSIS_PROGRESS: OnboardingAnalysisProgress =
  measuredAnalysisProgress(97);

export const FIXTURE_ORGANIZATION_MEMBERS: OnboardingOrganizationMembers = {
  count: 50,
  preview: [
    { id: "fixture-member-1", initials: "SU", name: "Sample User" },
    { id: "fixture-member-2", initials: "ET", name: "Example Teammate" },
    { id: "fixture-member-3", initials: "PC", name: "Placeholder Colleague" },
  ],
  status: "known",
};

export const FIXTURE_FIRST_MEMBER: OnboardingOrganizationMembers = {
  count: 0,
  preview: [],
  status: "known",
};

export const FIXTURE_ACCOUNT: OnboardingAccount = {
  email: "signed-in-user@example.com",
  status: "signed-in",
};

export const FIXTURE_JOINABLE_ORGANIZATION: OnboardingJoinableOrganization = {
  join: { authority: OnboardingJoinAuthority.Membership, id: "org_example" },
  name: "Example Organization",
  status: "available",
};

export const FIXTURE_ORGANIZATION_NAME = "Example Organization";

export const FIXTURE_ORGANIZATION_SLUG = "example-organization";

export const FIXTURE_GITHUB_DISCONNECTED: OnboardingGitHubConnection = {
  action: GitHubConnectAction.Connect,
  status: "disconnected",
};

export const FIXTURE_GITHUB_RECONNECT: OnboardingGitHubConnection = {
  action: GitHubConnectAction.Reconnect,
  status: "disconnected",
};

export const FIXTURE_GITHUB_CONNECTED: OnboardingGitHubConnection = {
  source: OnboardingGitHubConnectionSource.AccountProvider,
  status: "connected",
};

export function buildOnboardingContext(
  overrides: Partial<OnboardingContext> = {}
): OnboardingContext {
  return {
    host: OnboardingHost.Desktop,
    membership: OrganizationMembership.FirstUser,
    accountStatus: AccountStatus.None,
    accountProvider: null,
    githubConnected: false,
    desktopAppDownloaded: false,
    organizationHasSyncedSessionData: KnownFlag.Unknown,
    syncConsentRecorded: KnownFlag.Unknown,
    teamInvited: false,
    analysisStarted: true,
    tourCompleted: false,
    organizationActive: KnownFlag.No,
    ...overrides,
  };
}

export const FIXTURE_DOWNLOAD_HREFS: Readonly<Record<DesktopOs, string>> = {
  linux: "https://example.com/Closedloop.AppImage",
  mac: "https://example.com/Closedloop-universal.dmg",
  windows: "https://example.com/Closedloop-Setup.exe",
};

export const FIXTURE_OVERSHOT_SOURCE: OnboardingSessionSource = {
  detection: {
    analyzed: 72,
    analyzedWithheld: true,
    found: 68,
    status: "detected",
  },
  harness: "claude",
  label: "Claude Code",
};

export const FIXTURE_WITHHELD_RATIO_DISCOVERY: OnboardingSessionDiscovery = {
  estimate: { status: OnboardingAnalysisEstimateStatus.Calculating },
  logBytes: 2_576_980_378,
  sessionsAnalyzed: 8756,
  sessionsFound: 8789,
  sources: [
    FIXTURE_OVERSHOT_SOURCE,
    {
      detection: { analyzed: 7744, found: 7781, status: "detected" },
      harness: "codex",
      label: "Codex",
    },
    {
      detection: { analyzed: 940, found: 940, status: "detected" },
      harness: "cursor",
      label: "Cursor",
    },
  ],
  status: "measured",
};
