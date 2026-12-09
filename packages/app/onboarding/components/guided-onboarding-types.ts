import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import type {
  DesktopDownloadHrefs,
  DesktopOs,
} from "../lib/desktop-platform-availability";
import type {
  AccountEstablishedOnboardingEvent,
  OrganizationReadyOnboardingEvent,
} from "../lib/guided-onboarding-events";
import type { GuidedOnboardingSnapshotReadFailure } from "../lib/guided-onboarding-run";
import type { AuthMethod } from "./auth-methods";
import type {
  OnboardingAccount,
  OnboardingAnalysisProgress,
  OnboardingGitHubConnection,
  OnboardingInviteOutcome,
  OnboardingJoinableOrganization,
  OnboardingOrganizationJoin,
  OnboardingOrganizationMembers,
  OnboardingPendingOrganizationInvitation,
  OnboardingSessionDiscovery,
} from "./guided-onboarding-data";
import type { SyncConsentLevel } from "./sync-consent";

export type OrganizationDetails = {
  name: string;

  logoFile?: File;
  slug: string;
};

export type OrganizationLogoUploadHandler = (file: File) => Promise<void>;

export type OrganizationCreationHandler = (
  organization: OrganizationDetails
) => Promise<void> | void;

export type OrganizationRenameHandler = (organization: {
  name: string;
  slug: string;
}) => Promise<void> | void;

const WIZARD_RENDERS_PHASE = {
  [OnboardingPhase.Welcome]: true,
  [OnboardingPhase.SessionDiscovery]: true,
  [OnboardingPhase.Account]: true,
  [OnboardingPhase.CreateOrganization]: true,
  [OnboardingPhase.ChooseOrganization]: true,
  [OnboardingPhase.SyncPolicy]: true,
  [OnboardingPhase.DownloadDesktop]: true,
  [OnboardingPhase.InviteTeam]: true,
  [OnboardingPhase.ConnectGitHub]: true,

  [OnboardingPhase.DashboardAvailable]: false,
  [OnboardingPhase.DashboardTour]: false,
  [OnboardingPhase.Ready]: false,
} as const satisfies Record<OnboardingPhase, boolean>;

export type WizardPhase = {
  [Phase in OnboardingPhase]: (typeof WIZARD_RENDERS_PHASE)[Phase] extends true
    ? Phase
    : never;
}[OnboardingPhase];

export const WIZARD_PHASES: readonly WizardPhase[] = Object.values(
  OnboardingPhase
).filter((phase): phase is WizardPhase => WIZARD_RENDERS_PHASE[phase]);

export function isWizardPhase(phase: OnboardingPhase): phase is WizardPhase {
  return WIZARD_RENDERS_PHASE[phase];
}

export type GuidedOnboardingAnnotations = Partial<
  Record<WizardPhase, React.ReactNode>
>;

export type GuidedOnboardingStepNotices = Partial<
  Record<WizardPhase, React.ReactNode>
>;

export type GuidedOnboardingDialogProps = {
  account?: OnboardingAccount;
  discovery?: OnboardingSessionDiscovery;

  githubConnection?: OnboardingGitHubConnection;
  joinableOrganization?: OnboardingJoinableOrganization;
  /** A pending invitation held while an organization is already active. */
  pendingOrganizationInvitation?: OnboardingPendingOrganizationInvitation;
  members?: OnboardingOrganizationMembers;

  inviteOutcome?: OnboardingInviteOutcome;

  analysisStarted?: boolean;
  accountCreated?: boolean;
  accountMethod?: AuthMethod | null;

  allowSkipAccount?: boolean;
  allowStagedOrganizationLogo?: boolean;
  annotations?: GuidedOnboardingAnnotations;

  stepNotices?: GuidedOnboardingStepNotices;
  brand: React.ReactNode;
  desktopAppDownloaded?: boolean;

  desktopAppRunning?: boolean;
  /**
   * Whether the download step holds its forward moves until the organization
   * has a synced session (ISS-14953). The host derives it from the snapshot.
   */
  awaitingSyncedSession?: boolean;
  desktopMode?: boolean;

  githubConnecting?: boolean;

  githubConnectError?: string | null;

  accountPendingMethod?: AuthMethod | null;

  accountSignInError?: string | null;

  downloadHrefs: DesktopDownloadHrefs;

  platformOverride?: DesktopOs;

  installerGapFollowUp?: (os: DesktopOs) => React.ReactNode;
  existingOrganizationLogo?: React.ReactNode;
  invitedEmails?: readonly string[];
  newOrganizationLogo?: React.ReactNode;
  onBack?: () => void;
  onComplete: () => void;
  onConnectGitHub?: () => void;
  onCreateOrganization?: (
    organization: OrganizationDetails,
    event: OrganizationReadyOnboardingEvent
  ) => Promise<void> | void;
  onContinue?: () => void;
  onContinueFromDownload?: () => void;

  onContinueFromGitHub?: () => void;
  onContinueFromInvites?: () => void;
  onContinueFromOrganization?: (
    event: OrganizationReadyOnboardingEvent
  ) => void;

  onJoinOrganization?: (join: OnboardingOrganizationJoin) => void;

  onRetryJoinableOrganizationLookup?: () => void;

  onContinueFromSync?: (level: SyncConsentLevel) => void;
  onContinueWithEmail?: (
    email: string,
    event: AccountEstablishedOnboardingEvent
  ) => void;
  onContinueWithGitHub?: (event: AccountEstablishedOnboardingEvent) => void;
  onContinueWithGoogle?: (event: AccountEstablishedOnboardingEvent) => void;
  onDownloadApp?: () => void;
  onInviteTeam?: (emails: readonly string[]) => void;

  onRenameOrganization?: (
    organization: { name: string; slug: string },
    event: OrganizationReadyOnboardingEvent
  ) => void;
  onUploadOrganizationLogo?: OrganizationLogoUploadHandler;

  onSignIn?: () => void;
  onSignOut?: () => void;
  onSkipAccount?: () => void;

  onSkipGitHub?: () => void;
  onSkipInvites?: () => void;
  onStart?: () => void;

  onStartCreateOrganization?: () => void;
  onSyncLevelChange?: (level: SyncConsentLevel) => void;
  open: boolean;
  organizationChosen?: boolean;

  organizationName?: string;
  organizationSlug?: string;

  organizationCreationError?: string | null;

  organizationCreating?: boolean;

  organizationJoinError?: string | null;

  organizationJoining?: boolean;

  organizationRenameError?: string | null;

  organizationRenaming?: boolean;
  phase?: WizardPhase;
  privacyHref?: string;

  progress?: OnboardingAnalysisProgress;
  restoring?: boolean;
  /**
   * Set when the onboarding snapshot read failed with nothing cached: the
   * dialog shows the failed-sync step in place of any wizard screen.
   */
  snapshotReadFailure?: GuidedOnboardingSnapshotReadFailure;

  syncError?: string | null;
  syncLevel?: SyncConsentLevel | null;

  syncSaving?: boolean;
  termsHref?: string;
};

type ResolvedDialogProp =
  | "account"
  | "accountCreated"
  | "analysisStarted"
  | "accountMethod"
  | "accountPendingMethod"
  | "accountSignInError"
  | "allowSkipAccount"
  | "allowStagedOrganizationLogo"
  | "annotations"
  | "desktopAppDownloaded"
  | "desktopMode"
  | "discovery"
  | "githubConnectError"
  | "githubConnecting"
  | "githubConnection"
  | "invitedEmails"
  | "joinableOrganization"
  | "members"
  | "organizationChosen"
  | "organizationCreationError"
  | "organizationCreating"
  | "organizationJoinError"
  | "organizationJoining"
  | "organizationName"
  | "organizationRenameError"
  | "organizationRenaming"
  | "organizationSlug"
  | "privacyHref"
  | "progress"
  | "syncError"
  | "syncLevel"
  | "syncSaving"
  | "termsHref";

export type GuidedOnboardingPhaseSource = Omit<
  GuidedOnboardingDialogProps,
  | ResolvedDialogProp
  | "onSyncLevelChange"
  | "open"
  | "phase"
  | "restoring"
  | "snapshotReadFailure"
> &
  Required<Pick<GuidedOnboardingDialogProps, ResolvedDialogProp>> & {
    onSyncLevelChange: (level: SyncConsentLevel) => void;
  };
