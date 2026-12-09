export const OnboardingPhase = {
  Welcome: "welcome",

  SessionDiscovery: "session_discovery",

  Account: "account",

  CreateOrganization: "create_organization",

  ChooseOrganization: "choose_organization",

  SyncPolicy: "sync_policy",

  InviteTeam: "invite_team",

  DownloadDesktop: "download_desktop",

  ConnectGitHub: "connect_github",

  DashboardAvailable: "dashboard_available",

  DashboardTour: "dashboard_tour",

  Ready: "ready",
} as const;
export type OnboardingPhase =
  (typeof OnboardingPhase)[keyof typeof OnboardingPhase];

export const OnboardingHost = {
  Desktop: "desktop",
  Web: "web",
} as const;
export type OnboardingHost =
  (typeof OnboardingHost)[keyof typeof OnboardingHost];

export const OrganizationMembership = {
  FirstUser: "first_user",
  ExistingMember: "existing_member",
} as const;
export type OrganizationMembership =
  (typeof OrganizationMembership)[keyof typeof OrganizationMembership];

export const AccountProvider = {
  Email: "email",
  GitHub: "github",
  Google: "google",
} as const;
export type AccountProvider =
  (typeof AccountProvider)[keyof typeof AccountProvider];

export const AccountStatus = {
  None: "none",
  Skipped: "skipped",
  Established: "established",
} as const;
export type AccountStatus = (typeof AccountStatus)[keyof typeof AccountStatus];

export const KnownFlag = {
  Yes: "yes",
  No: "no",
  Unknown: "unknown",
} as const;
export type KnownFlag = (typeof KnownFlag)[keyof typeof KnownFlag];

export const PendingOnboardingStep = {
  CreateAccount: "create_account",
  DownloadDesktop: "download_desktop",
  ConnectGitHub: "connect_github",
  InviteTeam: "invite_team",
  ChooseSessionSync: "choose_session_sync",
} as const;
export type PendingOnboardingStep =
  (typeof PendingOnboardingStep)[keyof typeof PendingOnboardingStep];

export type OnboardingContext = {
  host: OnboardingHost;
  membership: OrganizationMembership;
  accountStatus: AccountStatus;
  accountProvider: AccountProvider | null;

  githubConnected: boolean;

  githubDataConnectionStatusMeasured?: true;
  desktopAppDownloaded: boolean;
  /**
   * Present only when the signed-in account holds a pending invitation to
   * another organization (ISS-15004, PRD-856 R10.3). The client states it from
   * the identity provider, like `organizationActive`, so the server never
   * measures it. It keeps the Choose-organization step from being skipped for an
   * active organization, so the invitation stays reachable.
   */
  pendingOrganizationInvitation?: true;
  /**
   * Present only when the server has `onboarding-sync-improvements` on for this
   * reader (ISS-14953): the Web download step then holds until a session has
   * synced. Additive: an older server omits it and nothing is held.
   */
  downloadSyncHold?: true;
  /**
   * Present only when this reader's own Desktop has had a sync accepted by the
   * server, including a sync that carried no sessions (ISS-14953, PRD-856 A1.1).
   * Additive: an older server omits it and the reader reads as not yet synced.
   */
  desktopSyncSucceeded?: true;
  /**
   * Authority: ISS-8375. Readers: the required-phase swap in
   * `apps/api/app/onboarding/guided/snapshot-service.ts`, and the Web download
   * hold (`awaitsSyncedSession` in
   * `packages/app/onboarding/lib/onboarding-transitions.ts`,
   * `refusedAtDownloadStep` in
   * `apps/api/app/onboarding/guided/download-gate.ts`, ISS-14953). It no longer
   * decides a download skip: ISS-12482 moved that to `membership`.
   */
  organizationHasSyncedSessionData: KnownFlag;
  teamInvited: boolean;

  syncConsentRecorded: KnownFlag;

  analysisStarted: boolean;
  tourCompleted: boolean;

  organizationActive: KnownFlag;
};

export type OnboardingMachineState = {
  phase: OnboardingPhase;

  history: readonly OnboardingPhase[];

  accountProvider: AccountProvider | null;

  resuming: boolean;

  organizationEstablished: boolean;
};

const DESKTOP_ONLY_PHASES: readonly OnboardingPhase[] = [
  OnboardingPhase.SessionDiscovery,
  OnboardingPhase.SyncPolicy,
];

const WEB_ONLY_PHASES: readonly OnboardingPhase[] = [
  OnboardingPhase.DownloadDesktop,
];

export function isPhaseReachableOnHost(
  phase: OnboardingPhase,
  host: OnboardingHost
): boolean {
  if (host === OnboardingHost.Desktop) {
    return !WEB_ONLY_PHASES.includes(phase);
  }
  return !DESKTOP_ONLY_PHASES.includes(phase);
}

export function createInitialOnboardingState(): OnboardingMachineState {
  return {
    phase: OnboardingPhase.Welcome,
    history: [],
    accountProvider: null,
    resuming: false,
    organizationEstablished: false,
  };
}

export function isBlockingPhase(phase: OnboardingPhase): boolean {
  return (
    phase !== OnboardingPhase.DashboardAvailable &&
    phase !== OnboardingPhase.DashboardTour &&
    phase !== OnboardingPhase.Ready
  );
}

export function isBackAllowedFrom(
  state: Pick<OnboardingMachineState, "history" | "phase">
): boolean {
  if (state.phase !== OnboardingPhase.DownloadDesktop) {
    return true;
  }
  const previous = state.history.at(-1);
  return previous !== undefined && isBlockingPhase(previous);
}
