import { DataSyncLevel } from "./data-sync-level.ts";

export const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isUuidV4(value: unknown): value is string {
  return typeof value === "string" && UUID_V4_PATTERN.test(value);
}

export const OnboardingAnalyticsEvent = {
  FlowStarted: "onboarding_flow_started",
  StepViewed: "onboarding_step_viewed",
  StepCompleted: "onboarding_step_completed",
  StepFailed: "onboarding_step_failed",
  StepSkipped: "onboarding_step_skipped",
  StepBack: "onboarding_step_back",
  CtaClicked: "onboarding_cta_clicked",
  FlowCompleted: "onboarding_flow_completed",
  TourStarted: "onboarding_tour_started",
  TourStepViewed: "onboarding_tour_step_viewed",
  TourCompleted: "onboarding_tour_completed",
  TourSkipped: "onboarding_tour_skipped",
  ChecklistItemCompleted: "onboarding_checklist_item_completed",
  ChecklistCompleted: "onboarding_checklist_completed",
  PageViewed: "page_viewed",
  ButtonClicked: "button_clicked",
} as const;
export type OnboardingAnalyticsEvent =
  (typeof OnboardingAnalyticsEvent)[keyof typeof OnboardingAnalyticsEvent];

export const OnboardingAnalyticsProperty = {
  Surface: "surface",
  FlowId: "flow_id",
  FirstOrgUser: "first_org_user",
  StepIndex: "step_index",
  Step: "step",
  FromStep: "from_step",
  EntryPoint: "entry_point",
  SkipAvailable: "skip_available",
  DeviceId: "device_id",
  DurationSeconds: "duration_seconds",
  StepsSkipped: "steps_skipped",
  CtaId: "cta_id",
  SessionsFoundCount: "sessions_found_count",
  HarnessesDetectedCount: "harnesses_detected_count",
  HarnessesDetected: "harnesses_detected",
  AccountProvider: "account_provider",
  AccountMode: "account_mode",
  FailureReason: "failure_reason",
  OrgMembership: "org_membership",
  SyncPolicyChoice: "sync_policy_choice",
  InvitesSentCount: "invites_sent_count",
  DownloadClicked: "download_clicked",
  GitHubConnected: "github_connected",
  TourSource: "tour_source",
  TourStepId: "tour_step_id",
  TourStepIndex: "tour_step_index",
  TourStepsViewedCount: "tour_steps_viewed_count",
  AtTourStepIndex: "at_tour_step_index",
  AtTourStepId: "at_tour_step_id",
  ItemId: "item_id",
  ItemsCompletedCount: "items_completed_count",
  PageName: "page_name",
  ButtonName: "button_name",
  SyncChoiceSelected: "sync_choice_selected",
  OwnAnalyzedSessionsVolume: "own_analyzed_sessions_volume",
  OrgAnalyzedSessionsVolume: "org_analyzed_sessions_volume",
} as const;
export type OnboardingAnalyticsProperty =
  (typeof OnboardingAnalyticsProperty)[keyof typeof OnboardingAnalyticsProperty];

export const OnboardingAnalyticsPageName = {
  Dashboard: "dashboard",
  Sessions: "sessions",
  Branches: "branches",
  SessionDetail: "session_detail",
  Settings: "settings",
  BranchDetail: "branch_detail",
  Agents: "agents",
  AgentDetail: "agent_detail",
  Insights: "insights",
  Plans: "plans",
  Approvals: "approvals",
  Requests: "requests",
  Diagnostics: "diagnostics",
  Help: "help",
  Inbox: "inbox",
  Issues: "issues",
  IssueDetail: "issue_detail",
  Documents: "documents",
  DocumentDetail: "document_detail",
  PrdDetail: "prd_detail",
  ImplementationPlanDetail: "implementation_plan_detail",
  MyTasks: "my_tasks",
  Search: "search",
  Projects: "projects",
  ProjectDetail: "project_detail",
  ArchivedProjects: "archived_projects",
  UserDetail: "user_detail",
  Build: "build",
  LostWork: "lost_work",
  TokenOpsWaste: "token_ops_waste",
  TokenCapitalization: "token_capitalization",
  Catalog: "catalog",
  Onboarding: "onboarding",
  SignIn: "sign_in",
  SignUp: "sign_up",
  SsoCallback: "sso_callback",
  GitHubConnect: "github_connect",
  DesktopConnect: "desktop_connect",
  DesktopAuthorize: "desktop_authorize",
  Landing: "landing",
  Pricing: "pricing",
  Blog: "blog",
  BlogPost: "blog_post",
  Community: "community",
  Resources: "resources",
  PrivacyPolicy: "privacy_policy",
  Terms: "terms",
  Docs: "docs",
  NotFound: "not_found",
} as const;
export type OnboardingAnalyticsPageName =
  (typeof OnboardingAnalyticsPageName)[keyof typeof OnboardingAnalyticsPageName];

export const OnboardingCtaId = {
  AuthGitHub: "auth_github",
  AuthGoogle: "auth_google",
  AuthEmail: "auth_email",
  SignIn: "sign_in",
  SignOut: "sign_out",
  PrivacyPolicy: "privacy_policy",
  Terms: "terms",
  TourBack: "tour_back",
  GettingStartedInvite: "getting_started_invite",
} as const;
export type OnboardingCtaId =
  (typeof OnboardingCtaId)[keyof typeof OnboardingCtaId];

export const OnboardingEntryPoint = {
  FreshInstall: "fresh_install",
  WebSignup: "web_signup",
  InviteLink: "invite_link",
} as const;
export type OnboardingEntryPoint =
  (typeof OnboardingEntryPoint)[keyof typeof OnboardingEntryPoint];

export const FirstOrgUserValue = {
  True: "true",
  False: "false",
  Unknown: "unknown",
} as const;
export type FirstOrgUserValue =
  (typeof FirstOrgUserValue)[keyof typeof FirstOrgUserValue];

export const OnboardingAccountMode = {
  Created: "created",
  SignedIn: "signed_in",
  LoggedOut: "logged_out",
  CreationUnconfirmed: "creation_unconfirmed",
  CreationUnattempted: "creation_unattempted",
  Unknown: "unknown",
} as const;
export type OnboardingAccountMode =
  (typeof OnboardingAccountMode)[keyof typeof OnboardingAccountMode];

export type OnboardingAccountModes = readonly [
  OnboardingAccountMode,
  ...OnboardingAccountMode[],
];

export const OnboardingAccountOutcome = {
  CreatedSignedIn: "created_signed_in",
  CreatedLoggedOut: "created_logged_out",
  SignedIn: "signed_in",
  LoggedOut: "logged_out",
  Unknown: "unknown",
} as const;
export type OnboardingAccountOutcome =
  (typeof OnboardingAccountOutcome)[keyof typeof OnboardingAccountOutcome];

const ACCOUNT_MODES_BY_OUTCOME: Record<
  OnboardingAccountOutcome,
  OnboardingAccountModes
> = {
  [OnboardingAccountOutcome.CreatedSignedIn]: [
    OnboardingAccountMode.Created,
    OnboardingAccountMode.SignedIn,
  ],
  [OnboardingAccountOutcome.CreatedLoggedOut]: [
    OnboardingAccountMode.Created,
    OnboardingAccountMode.LoggedOut,
  ],
  [OnboardingAccountOutcome.SignedIn]: [OnboardingAccountMode.SignedIn],
  [OnboardingAccountOutcome.LoggedOut]: [OnboardingAccountMode.LoggedOut],
  [OnboardingAccountOutcome.Unknown]: [OnboardingAccountMode.Unknown],
};

export function onboardingAccountModesForOutcome(
  outcome: OnboardingAccountOutcome | null | undefined
): OnboardingAccountModes {
  return (
    ACCOUNT_MODES_BY_OUTCOME[outcome ?? OnboardingAccountOutcome.Unknown] ??
    ACCOUNT_MODES_BY_OUTCOME[OnboardingAccountOutcome.Unknown]
  );
}

export const OnboardingSyncPolicyChoice = {
  FullTranscripts: "full_transcripts",
  RedactedTranscripts: "redacted_transcripts",
  MetadataOnly: "metadata_only",
  Off: "off",
} as const;
export type OnboardingSyncPolicyChoice =
  (typeof OnboardingSyncPolicyChoice)[keyof typeof OnboardingSyncPolicyChoice];

const SYNC_POLICY_CHOICE_BY_LEVEL: Record<
  DataSyncLevel,
  OnboardingSyncPolicyChoice
> = {
  [DataSyncLevel.Full]: OnboardingSyncPolicyChoice.FullTranscripts,
  [DataSyncLevel.Redacted]: OnboardingSyncPolicyChoice.RedactedTranscripts,
  [DataSyncLevel.Metadata]: OnboardingSyncPolicyChoice.MetadataOnly,
  [DataSyncLevel.Off]: OnboardingSyncPolicyChoice.Off,
};

export function syncPolicyChoiceForDataSyncLevel(
  level: DataSyncLevel
): OnboardingSyncPolicyChoice {
  return SYNC_POLICY_CHOICE_BY_LEVEL[level];
}

export const OrgMembershipOutcome = {
  Created: "created",
  Joined: "joined",
} as const;
export type OrgMembershipOutcome =
  (typeof OrgMembershipOutcome)[keyof typeof OrgMembershipOutcome];

export const OnboardingTourSource = {
  Onboarding: "onboarding",
  WebTeammateData: "web_teammate_data",
} as const;
export type OnboardingTourSource =
  (typeof OnboardingTourSource)[keyof typeof OnboardingTourSource];

export const SessionVolumeBucket = {
  Zero: "0",
  OneToNine: "1-9",
  TenToNinetyNine: "10-99",
  HundredPlus: "100+",
} as const;
export type SessionVolumeBucket =
  (typeof SessionVolumeBucket)[keyof typeof SessionVolumeBucket];

export const UnknownSessionVolume = "unknown" as const;

export function bucketSessionVolume(count: number): SessionVolumeBucket | null {
  if (!Number.isInteger(count) || count < 0) {
    return null;
  }
  if (count === 0) {
    return SessionVolumeBucket.Zero;
  }
  if (count <= 9) {
    return SessionVolumeBucket.OneToNine;
  }
  if (count <= 99) {
    return SessionVolumeBucket.TenToNinetyNine;
  }
  return SessionVolumeBucket.HundredPlus;
}

export const OnboardingFailureReason = {
  Unavailable: "unavailable",
  AlreadyInProgress: "already_in_progress",
  StartFailed: "start_failed",
  OpenFailed: "open_failed",
  RedirectTimeout: "redirect_timeout",
  StateMismatch: "state_mismatch",
  Expired: "expired",
  Cancelled: "cancelled",
  ExchangeFailed: "exchange_failed",
} as const;
export type OnboardingFailureReason =
  (typeof OnboardingFailureReason)[keyof typeof OnboardingFailureReason];

const FAILED_ACCOUNT_MODES_BY_OUTCOME: Record<
  OnboardingAccountOutcome,
  (browserOpened: boolean) => OnboardingAccountModes | null
> = {
  [OnboardingAccountOutcome.CreatedSignedIn]: () => null,
  [OnboardingAccountOutcome.SignedIn]: () => null,
  [OnboardingAccountOutcome.CreatedLoggedOut]: () =>
    onboardingAccountModesForOutcome(OnboardingAccountOutcome.CreatedLoggedOut),
  [OnboardingAccountOutcome.LoggedOut]: (browserOpened) =>
    browserOpened
      ? [OnboardingAccountMode.CreationUnconfirmed]
      : [OnboardingAccountMode.CreationUnattempted],
  [OnboardingAccountOutcome.Unknown]: () => [OnboardingAccountMode.Unknown],
};

export function onboardingFailedAccountModesForOutcome(
  outcome: OnboardingAccountOutcome | null | undefined,
  browserOpened: boolean
): OnboardingAccountModes | null {
  const key = outcome ?? OnboardingAccountOutcome.Unknown;
  if (!Object.hasOwn(FAILED_ACCOUNT_MODES_BY_OUTCOME, key)) {
    return [OnboardingAccountMode.Unknown];
  }
  return FAILED_ACCOUNT_MODES_BY_OUTCOME[key](browserOpened);
}

export const UnknownSyncChoice = "unknown" as const;
