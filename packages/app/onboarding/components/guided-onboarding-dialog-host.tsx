"use client";

import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import type { GitHubIntegrationStatus } from "@repo/api/src/types/github";
import {
  type OnboardingAccountModes,
  syncPolicyChoiceForDataSyncLevel,
} from "@repo/api/src/types/onboarding-analytics";
import {
  OnboardingEvent,
  type OnboardingEventInput,
} from "@repo/api/src/types/onboarding-events";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import { restoreOnboardingState } from "@repo/api/src/types/onboarding-persistence";
import {
  AccountProvider,
  isBackAllowedFrom,
  KnownFlag,
  type OnboardingHost,
  type OnboardingMachineState,
  OnboardingPhase,
  OrganizationMembership,
} from "@repo/api/src/types/onboarding-phase";
import {
  SettingsLocalDeviceStatus,
  type SettingsLocalSyncPolicyProjection,
} from "@repo/api/src/types/settings-host-capabilities";
import { WorkspaceExperience } from "@repo/api/src/types/workspace-experience";
import {
  type ComponentProps,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  isOrganizationSlugConflict,
  ORGANIZATION_SLUG_CONFLICT_MESSAGE,
} from "../../organizations/lib/organization-slug-conflict";
import { useOptionalAuthSnapshot } from "../../shared/auth/use-auth-snapshot";
import { useLocalSyncPolicy } from "../../shared/settings-host/use-local-sync-policy";
import { useDesktopAppRunning } from "../hooks/use-desktop-presence";
import {
  useGuidedOnboardingSnapshot,
  useGuidedOnboardingTransition,
} from "../hooks/use-guided-onboarding";
import { useOnboardingFunnelAnalytics } from "../hooks/use-onboarding-analytics";
import { useOnboardingInviteStepOutcome } from "../hooks/use-onboarding-invite-step-outcome";
import { useOnboardingInviteTeam } from "../hooks/use-onboarding-invite-team";
import { useOnboardingModalOpen } from "../hooks/use-onboarding-modal-open";
import { useOnboardingOrganizationJoin } from "../hooks/use-onboarding-organization-join";
import { useOnboardingOrganizationMembers } from "../hooks/use-onboarding-organization-members";
import { DEFAULT_DESKTOP_DOWNLOAD_HREFS } from "../lib/desktop-platform-availability";
import {
  createAccountEstablishedEventForProvider,
  createOrganizationReadyEvent,
} from "../lib/guided-onboarding-events";
import type { GuidedOnboardingRun } from "../lib/guided-onboarding-run";
import {
  OnboardingRunStanding,
  resolveAnalysisBannerInputs,
} from "../lib/onboarding-analysis-banner-inputs";
import { endOnboardingFlowSession } from "../lib/onboarding-flow-session";
import type { OnboardingTransitionAnalyticsOutcome } from "../lib/onboarding-funnel-analytics";
import { deriveGuidedOnboardingGitHubConnection } from "../lib/onboarding-github-connection";
import { inviteEvidenceIdentity } from "../lib/onboarding-invite-identity";
import {
  countInvitesSent,
  discoveryAnalyticsOutcome,
} from "../lib/onboarding-step-analytics-outcomes";
import {
  chooseActiveOrganization,
  hasLeftWelcomeThroughStart,
  organizationActiveFlag,
} from "../lib/onboarding-transitions";
import type { AuthMethod } from "./auth-methods";
import {
  type AccountSelectHandler,
  buildAccountMethodHandlers,
  readerHasAccount,
} from "./guided-onboarding-account-wiring";
import {
  type OnboardingAccount,
  type OnboardingJoinableOrganization,
  type OnboardingOrganizationJoin,
  type OnboardingPendingOrganizationInvitation,
  UNKNOWN_ACCOUNT,
  UNKNOWN_ANALYSIS_PROGRESS,
  UNKNOWN_JOINABLE_ORGANIZATION,
  UNKNOWN_SESSION_DISCOVERY,
} from "./guided-onboarding-data";
import { GuidedOnboardingDialog } from "./guided-onboarding-dialog";
import {
  holdsDownloadForSyncedSession,
  resolveDialogRestoring,
  resolveRunReadPending,
} from "./guided-onboarding-host-holds";
import { useSnapshotReadFailure } from "./guided-onboarding-snapshot-read-failure";
import type {
  GuidedOnboardingDialogProps,
  OrganizationCreationHandler,
  OrganizationDetails,
  OrganizationRenameHandler,
} from "./guided-onboarding-types";
import { isWizardPhase } from "./guided-onboarding-types";
import { OnboardingAnalysisBanner } from "./onboarding-analysis-banner";
import type { SyncConsentLevel } from "./sync-consent";

export type GuidedOnboardingDialogHostProps = {
  account?: OnboardingAccount;

  accountMode?: OnboardingAccountModes;

  accountPendingMethod?: AuthMethod | null;

  accountSignInError?: string | null;

  analysisSettled?: boolean;
  analysisStarted: boolean;
  allowStagedOrganizationLogo?: boolean;
  brand: ReactNode;
  dashboardActive: boolean;
  desktopMode: boolean;
  discovery?: GuidedOnboardingDialogProps["discovery"];
  downloadHrefs?: GuidedOnboardingDialogProps["downloadHrefs"];
  githubConnectError?: string | null;
  githubConnecting?: boolean;
  githubStatus?: GitHubIntegrationStatus | null;
  host: OnboardingHost;
  joinableOrganization?: OnboardingJoinableOrganization;
  /**
   * A pending invitation to another organization, while one is already active.
   * Keeps the Choose step reachable so the reader can accept it (ISS-15004).
   */
  pendingOrganizationInvitation?: OnboardingPendingOrganizationInvitation;
  /**
   * The invitation lookup behind `pendingOrganizationInvitation` has not
   * reported yet. Holds the steps whose forward move decides whether to skip
   * Choose, so an invitation that arrives late is not skipped past.
   */
  organizationInvitationsLoading?: boolean;

  onCreateOrganization?: OrganizationCreationHandler;

  onRenameOrganization?: OrganizationRenameHandler;

  onJoinOrganization?: (
    join: OnboardingOrganizationJoin
  ) => Promise<void> | void;

  onRetryJoinableOrganizationLookup?: () => void;
  onAccountSelect?: AccountSelectHandler;
  onBackFallback: () => void;
  onConnectGitHub?: () => void;

  onAnalysisBannerHeightChange?: (height: number) => void;

  onAnalysisAgreed?: () => void;

  analysisBannerOverride?: Omit<
    ComponentProps<typeof OnboardingAnalysisBanner>,
    "onHeightChange"
  >;
  onDashboardAvailable: () => void;
  onDownloadDesktop?: () => void;

  onOpenChange?: (open: boolean) => void;

  onSignIn?: () => void;

  onSignOut?: () => void | Promise<void>;
  organizationChosen?: boolean;
  organizationCreateFailedMessage?: string;
  organizationName?: string;
  organizationRenameFailedMessage?: string;
  organizationSlug?: string;
  progress?: GuidedOnboardingDialogProps["progress"];

  run?: GuidedOnboardingRun;
  syncConsentRecorded?: KnownFlag;
  syncSaveFailedMessage?: string;
};

export function GuidedOnboardingDialogHost({
  account = UNKNOWN_ACCOUNT,
  accountMode,
  accountPendingMethod = null,
  accountSignInError = null,
  analysisSettled = true,
  analysisStarted,
  allowStagedOrganizationLogo = false,
  brand,
  dashboardActive,
  desktopMode,
  discovery = UNKNOWN_SESSION_DISCOVERY,
  downloadHrefs = DEFAULT_DESKTOP_DOWNLOAD_HREFS,
  githubConnectError = null,
  githubConnecting = false,
  githubStatus,
  host,
  joinableOrganization = UNKNOWN_JOINABLE_ORGANIZATION,
  pendingOrganizationInvitation,
  organizationInvitationsLoading,
  onAccountSelect,
  onAnalysisAgreed,
  onAnalysisBannerHeightChange,
  analysisBannerOverride,
  onBackFallback,
  onConnectGitHub,
  onDashboardAvailable,
  onDownloadDesktop,
  onOpenChange,
  onSignIn,
  onSignOut,
  organizationChosen = false,
  organizationCreateFailedMessage = DEFAULT_ORGANIZATION_CREATE_FAILED_MESSAGE,
  organizationName = "",
  organizationRenameFailedMessage = DEFAULT_ORGANIZATION_RENAME_FAILED_MESSAGE,
  organizationSlug = "",
  progress = UNKNOWN_ANALYSIS_PROGRESS,
  run,
  syncConsentRecorded = KnownFlag.Unknown,
  syncSaveFailedMessage = DEFAULT_SYNC_SAVE_FAILED_MESSAGE,
  onCreateOrganization,
  onRenameOrganization,
  onJoinOrganization,
  onRetryJoinableOrganizationLookup,
}: GuidedOnboardingDialogHostProps) {
  const snapshotQuery = useGuidedOnboardingSnapshot(host, {
    enabled: run === undefined,
  });
  const transition = useGuidedOnboardingTransition({
    analysisStarted,
    experienceVariant: WorkspaceExperience.V2,
    host,
    pendingOrganizationInvitation: pendingOrganizationInvitation !== undefined,
    syncConsentRecorded,
  });
  const snapshot = run ? run.snapshot : (snapshotQuery.data ?? null);
  const authSnapshot = useOptionalAuthSnapshot();
  const organizationActive = runOrganizationActive(run, authSnapshot);
  const currentState = useMemo(
    () =>
      snapshot
        ? chooseActiveOrganization(
            restoreOnboardingState(snapshot.state, host).state,
            organizationActive
          )
        : null,
    [host, organizationActive, snapshot]
  );
  const [recoveredRevision, setRecoveredRevision] = useState<number | null>(
    null
  );
  // Fail closed (ISS-14790, Saffi Hingorani 2026-12-01): an errored read with
  // nothing cached keeps a signed-in reader with an active organization on
  // onboarding, in the failed-sync state, rather than silently dropping the
  // gate. Whether they owe onboarding is deliberately not inferred. The web
  // shell's suppressed routes never mount this host.
  const snapshotReadFailure = useSnapshotReadFailure(
    run,
    snapshotQuery,
    authSnapshot
  );
  const runReadPending = resolveRunReadPending({
    authLoaded: authSnapshot.isLoaded,
    readFailureShown: snapshotReadFailure !== undefined,
    run,
    serverReadLoading: snapshotQuery.isLoading,
  });
  const open = useOnboardingModalOpen(
    snapshot,
    currentState,
    recoveredRevision,
    onOpenChange,
    snapshotReadFailure !== undefined
  );

  const serverPostTransition = useTransitionPoster(
    host,
    onDashboardAvailable,
    transition.mutate
  );
  const postTransition = run ? run.postTransition : serverPostTransition;
  const postCurrentTransition = useCallback(
    (event: OnboardingEventInput, callbacks?: TransitionCallbacks) => {
      if (!snapshot) {
        return;
      }

      if (callbacks === undefined) {
        postTransition(snapshot, event);
      } else {
        postTransition(snapshot, event, callbacks);
      }
      setRecoveredRevision(null);
    },
    [postTransition, snapshot]
  );
  const { captureFlowView } = useOnboardingFunnelAnalytics(host);

  const handleSignOut = useCallback(() => {
    Promise.resolve(onSignOut?.()).then(
      () => {
        endOnboardingFlowSession();
      },
      () => undefined
    );
  }, [onSignOut]);

  useEffect(() => {
    if (open && currentState) {
      captureFlowView(currentState);
    }
  }, [captureFlowView, currentState, open]);

  const analysisAgreed =
    currentState !== null && hasLeftWelcomeThroughStart(currentState);
  useEffect(() => {
    if (analysisAgreed) {
      onAnalysisAgreed?.();
    }
  }, [analysisAgreed, onAnalysisAgreed]);

  const currentPhase = currentState?.phase;

  const desktopAppRunning = useDesktopAppRunning(
    open && currentPhase === OnboardingPhase.DownloadDesktop && !desktopMode
  );

  const runStanding = resolveRunStanding({
    phase: currentPhase,
    readPending: runReadPending,
  });

  useLayoutEffect(() => {
    onOpenChange?.(open);
    return () => onOpenChange?.(false);
  }, [onOpenChange, open]);
  const invite = useOnboardingInviteTeam(inviteEvidenceIdentity(authSnapshot));
  const inviteStep = useOnboardingInviteStepOutcome({
    active: open && currentPhase === OnboardingPhase.InviteTeam,
    onAdvance: (onSettled) =>
      postCurrentTransition(
        { type: OnboardingEvent.SendInvitations },
        {
          analytics: { invitesSentCount: countInvitesSent(invite.outcome) },
          onSettled,
        }
      ),
    outcome: invite.outcome,
  });
  const members = useOnboardingOrganizationMembers({
    enabled: open && currentPhase === OnboardingPhase.InviteTeam,
  });
  const syncPolicy = useLocalSyncPolicy();
  const syncProjection = getReadySyncPolicyProjection(syncPolicy.state);
  const syncReadError = getSyncReadError(
    syncPolicy.supported,
    syncPolicy.state
  );
  const [selectedSyncLevel, setSelectedSyncLevel] =
    useState<SyncConsentLevel | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [organizationCreationError, setOrganizationCreationError] = useState<
    string | null
  >(null);
  const [organizationCreating, setOrganizationCreating] = useState(false);
  const [organizationRenameError, setOrganizationRenameError] = useState<
    string | null
  >(null);
  const [organizationRenaming, setOrganizationRenaming] = useState(false);
  const organizationJoin = useOnboardingOrganizationJoin({
    canPost: snapshot !== null,
    onJoinOrganization,
    // Joining from beside an active organization switches the session's
    // organization, so this run's revision belongs to the one being left: the
    // new organization reads its own run (ISS-15004).
    onJoined: () => {
      if (pendingOrganizationInvitation === undefined) {
        postCurrentTransition(createOrganizationReadyEvent());
      }
    },
  });
  const [pendingSync, setPendingSync] = useState<PendingSyncTransition | null>(
    null
  );
  const syncPolicyLevel = toSyncConsentLevel(syncProjection);
  const syncLevel = syncProjection
    ? (selectedSyncLevel ?? syncPolicyLevel)
    : null;

  useEffect(() => {
    setSelectedSyncLevel(
      syncPolicy.state.status === "pending" ? null : syncPolicyLevel
    );
  }, [syncPolicyLevel, syncPolicy.state.status]);

  useEffect(() => {
    if (!pendingSync) {
      return;
    }
    if (syncPolicy.isWriting) {
      if (!pendingSync.writeObserved) {
        setPendingSync({ ...pendingSync, writeObserved: true });
      }
      return;
    }
    if (pendingSync.writeObserved && syncPolicy.writeOutcome === null) {
      setPendingSync(null);
    }
  }, [pendingSync, syncPolicy.isWriting, syncPolicy.writeOutcome]);

  useEffect(() => {
    if (currentPhase !== OnboardingPhase.SyncPolicy) {
      setPendingSync(null);
      setSyncError(null);
    }
  }, [currentPhase]);

  useEffect(() => {
    if (currentPhase !== OnboardingPhase.CreateOrganization) {
      setOrganizationCreationError(null);
      setOrganizationCreating(false);
    }
  }, [currentPhase]);

  useEffect(() => {
    if (currentPhase !== OnboardingPhase.ChooseOrganization) {
      setOrganizationRenameError(null);
      setOrganizationRenaming(false);
    }
  }, [currentPhase]);

  useEffect(() => {
    if (
      !pendingSync ||
      syncPolicy.isWriting ||
      syncPolicy.writeOutcome === null
    ) {
      return;
    }
    const outcome = syncPolicy.writeOutcome;
    if (
      outcome.status === SettingsLocalDeviceStatus.Ready &&
      outcome.recorded
    ) {
      postTransition(
        pendingSync.snapshot,
        { type: OnboardingEvent.ContinueFromSyncPolicy },
        {
          analytics: {
            syncPolicyChoice: syncPolicyChoiceForDataSyncLevel(
              pendingSync.level
            ),
          },
          onSettled: () => setPendingSync(null),
        }
      );
      return;
    }
    setPendingSync(null);
    setSyncError(syncSaveFailedMessage);
  }, [
    pendingSync,
    postTransition,
    syncPolicy.isWriting,
    syncPolicy.writeOutcome,
    syncSaveFailedMessage,
  ]);

  const dashboardEnteredRevisionRef = useRef<number | null>(null);
  useEffect(() => {
    if (
      !(dashboardActive && snapshot && currentState) ||
      currentState.phase !== OnboardingPhase.DashboardAvailable ||
      transition.isPending
    ) {
      return;
    }
    if (dashboardEnteredRevisionRef.current === snapshot.revision) {
      return;
    }
    dashboardEnteredRevisionRef.current = snapshot.revision;
    postTransition(snapshot, { type: OnboardingEvent.DashboardEntered });
  }, [
    currentState,
    dashboardActive,
    postTransition,
    snapshot,
    transition.isPending,
  ]);

  const githubConnection = deriveGuidedOnboardingGitHubConnection({
    context: snapshot?.context,
    host,
    status: githubStatus,
  });
  const accountEstablished = readerHasAccount(snapshot, account);
  const accountMethodHandlers = buildAccountMethodHandlers(onAccountSelect);
  const phase =
    currentState && isWizardPhaseForHost(currentState)
      ? currentState.phase
      : undefined;

  return (
    <>
      {}
      {onAnalysisBannerHeightChange ? (
        <OnboardingAnalysisBanner
          {...resolveAnalysisBannerInputs({
            discovery,
            history: currentState?.history,
            override: analysisBannerOverride,
            phase: currentPhase,
            progress,
            runStanding,
            settled: analysisSettled,
          })}
          onHeightChange={onAnalysisBannerHeightChange}
        />
      ) : null}
      <GuidedOnboardingDialog
        account={account}
        accountCreated={accountEstablished}
        accountMethod={accountMethodForProvider(
          snapshot?.context.accountProvider
        )}
        accountPendingMethod={accountPendingMethod}
        accountSignInError={accountSignInError}
        allowStagedOrganizationLogo={
          allowStagedOrganizationLogo && Boolean(onCreateOrganization)
        }
        analysisStarted={analysisStarted}
        awaitingSyncedSession={holdsDownloadForSyncedSession(
          snapshot,
          currentState
        )}
        brand={brand}
        desktopAppDownloaded={snapshot?.context.desktopAppDownloaded ?? false}
        desktopAppRunning={desktopAppRunning}
        desktopMode={desktopMode}
        discovery={discovery}
        downloadHrefs={downloadHrefs}
        githubConnectError={githubConnectError}
        githubConnecting={githubConnecting}
        githubConnection={githubConnection}
        invitedEmails={invite.invitedEmails}
        inviteOutcome={inviteStep.stepOutcome}
        joinableOrganization={joinableOrganization}
        members={members}
        onBack={offeredBack(currentState, handleBack)}
        onComplete={handleComplete}
        onConnectGitHub={onConnectGitHub}
        onContinue={() =>
          postCurrentTransition(
            { type: OnboardingEvent.ContinueFromDiscovery },
            { analytics: discoveryAnalyticsOutcome(discovery) }
          )
        }
        onContinueFromDownload={handleDownloadContinue}
        onContinueFromGitHub={() =>
          postCurrentTransition({ type: OnboardingEvent.ConnectGitHub })
        }
        onContinueFromInvites={inviteStep.advance}
        onContinueFromOrganization={(event) => postCurrentTransition(event)}
        onContinueFromSync={handleSyncContinue}
        onContinueWithEmail={accountMethodHandlers.onContinueWithEmail}
        onContinueWithGitHub={accountMethodHandlers.onContinueWithGitHub}
        onContinueWithGoogle={accountMethodHandlers.onContinueWithGoogle}
        onCreateOrganization={handleOrganizationReady}
        onDownloadApp={handleDownloadContinue}
        onInviteTeam={(emails) => {
          invite.invite(emails).catch(() => undefined);
        }}
        onJoinOrganization={organizationJoin.join}
        onRenameOrganization={
          offersOrganizationRename(snapshot, onRenameOrganization)
            ? handleOrganizationRenamed
            : undefined
        }
        onRetryJoinableOrganizationLookup={onRetryJoinableOrganizationLookup}
        onSignIn={onSignIn}
        onSignOut={onSignOut ? handleSignOut : undefined}
        onSkipAccount={() =>
          postCurrentTransition({ type: OnboardingEvent.SkipAccount })
        }
        onSkipGitHub={buildGitHubSkipHandler(
          currentState,
          postCurrentTransition
        )}
        onSkipInvites={() =>
          inviteStep.leave((onSettled) =>
            postCurrentTransition(
              { type: OnboardingEvent.SkipInvitations },
              { onSettled }
            )
          )
        }
        onStart={() => postCurrentTransition({ type: OnboardingEvent.Start })}
        onSyncLevelChange={(level) => {
          setSelectedSyncLevel(level);
          setSyncError(null);
        }}
        open={open}
        organizationChosen={organizationChosen}
        organizationCreating={organizationCreating}
        organizationCreationError={organizationCreationError}
        organizationJoinError={organizationJoin.error}
        organizationJoining={organizationJoin.joining}
        organizationName={organizationName}
        organizationRenameError={organizationRenameError}
        organizationRenaming={organizationRenaming}
        organizationSlug={organizationSlug}
        pendingOrganizationInvitation={pendingOrganizationInvitation}
        phase={phase}
        progress={progress}
        restoring={resolveDialogRestoring({
          invitationsLoading: organizationInvitationsLoading,
          phase: currentPhase,
          run,
          serverReadLoading: snapshotQuery.isLoading,
        })}
        snapshotReadFailure={snapshotReadFailure}
        syncError={syncError ?? syncReadError}
        syncLevel={syncLevel}
        syncSaving={
          syncPolicy.isWriting || (pendingSync !== null && transition.isPending)
        }
      />
    </>
  );

  function handleBack() {
    if (inviteStep.isLeaving()) {
      return;
    }
    if (!(snapshot && currentState)) {
      onBackFallback();
      return;
    }
    if (currentState.history.length > 0) {
      if (currentPhase === OnboardingPhase.InviteTeam) {
        inviteStep.leave((onSettled) =>
          postCurrentTransition({ type: OnboardingEvent.Back }, { onSettled })
        );
      } else {
        postCurrentTransition({ type: OnboardingEvent.Back });
      }
      return;
    }
    setRecoveredRevision(snapshot.revision);
    onBackFallback();
  }

  function handleComplete() {
    if (
      snapshot &&
      currentState?.phase === OnboardingPhase.Account &&
      accountEstablished
    ) {
      postCurrentTransition(
        createAccountEstablishedEventForProvider(
          snapshot.context.accountProvider
        ),

        accountMode === undefined ? undefined : { analytics: { accountMode } }
      );
      return;
    }
    onDashboardAvailable();
  }

  function handleDownloadContinue() {
    onDownloadDesktop?.();
    postCurrentTransition({ type: OnboardingEvent.DownloadDesktopApp });
  }

  function handleOrganizationReady(
    organization: OrganizationDetails,
    event: OnboardingEventInput
  ) {
    if (!(snapshot && onCreateOrganization)) {
      setOrganizationCreationError(ORGANIZATION_CREATE_UNAVAILABLE_MESSAGE);
      return;
    }
    const submittedSnapshot = snapshot;
    setOrganizationCreationError(null);
    setOrganizationCreating(true);
    Promise.resolve(onCreateOrganization(organization))
      .then(() => {
        postTransition(submittedSnapshot, event, {
          onSettled: () => setOrganizationCreating(false),
        });
      })
      .catch(() => {
        setOrganizationCreating(false);
        setOrganizationCreationError(organizationCreateFailedMessage);
      });
  }

  function handleOrganizationRenamed(
    organization: { name: string; slug: string },
    event: OnboardingEventInput
  ) {
    if (!(snapshot && onRenameOrganization)) {
      setOrganizationRenameError(organizationRenameFailedMessage);
      return;
    }
    const submittedSnapshot = snapshot;
    setOrganizationRenameError(null);
    setOrganizationRenaming(true);
    Promise.resolve(onRenameOrganization(organization))
      .then(() => {
        postTransition(submittedSnapshot, event, {
          onSettled: () => setOrganizationRenaming(false),
        });
      })
      .catch((error: unknown) => {
        setOrganizationRenaming(false);
        setOrganizationRenameError(
          isOrganizationSlugConflict(error)
            ? ORGANIZATION_SLUG_CONFLICT_MESSAGE
            : organizationRenameFailedMessage
        );
      });
  }

  function handleSyncContinue(level: SyncConsentLevel) {
    if (!(snapshot && syncProjection)) {
      setSyncError(syncSaveFailedMessage);
      return;
    }
    setSyncError(null);
    setPendingSync({ level, snapshot, writeObserved: false });
    syncPolicy.write(level);
  }
}

function offersOrganizationRename(
  snapshot: GuidedOnboardingSnapshot | null,
  onRenameOrganization: OrganizationRenameHandler | undefined
): boolean {
  return (
    onRenameOrganization !== undefined &&
    snapshot?.context.membership === OrganizationMembership.FirstUser
  );
}

const DEFAULT_SYNC_SAVE_FAILED_MESSAGE =
  "We couldn't save your choice. Please try again.";
const DEFAULT_ORGANIZATION_CREATE_FAILED_MESSAGE =
  "We couldn't create your organization. Please try again.";
const DEFAULT_ORGANIZATION_RENAME_FAILED_MESSAGE =
  "We couldn't save your organization. Please try again.";
const ORGANIZATION_CREATE_UNAVAILABLE_MESSAGE =
  "Organization creation isn't available here yet. Create one from the web app, then return to onboarding.";

type PendingSyncTransition = {
  level: SyncConsentLevel;
  snapshot: GuidedOnboardingSnapshot;
  writeObserved: boolean;
};

type TransitionPoster = ReturnType<
  typeof useGuidedOnboardingTransition
>["mutate"];

type TransitionCallbacks = {
  onSettled?: () => void;

  analytics?: OnboardingTransitionAnalyticsOutcome;
};

function useTransitionPoster(
  host: OnboardingHost,
  onDashboardAvailable: () => void,
  mutate: TransitionPoster
) {
  return useCallback(
    (
      snapshot: GuidedOnboardingSnapshot,
      event: OnboardingEventInput,
      callbacks?: TransitionCallbacks
    ) => {
      mutate(
        { analytics: callbacks?.analytics, event, snapshot },
        {
          onSettled: callbacks?.onSettled,
          onSuccess: (nextSnapshot) => {
            if (nextSnapshot === null) {
              return;
            }
            const nextState = restoreOnboardingState(
              nextSnapshot.state,
              host
            ).state;
            if (nextState.phase === OnboardingPhase.DashboardAvailable) {
              onDashboardAvailable();
            }
          },
        }
      );
    },
    [host, mutate, onDashboardAvailable]
  );
}

function getReadySyncPolicyProjection(
  state: ReturnType<typeof useLocalSyncPolicy>["state"]
): Extract<
  SettingsLocalSyncPolicyProjection,
  { status: typeof SettingsLocalDeviceStatus.Ready }
> | null {
  if (
    state.status === "settled" &&
    state.projection.status === SettingsLocalDeviceStatus.Ready
  ) {
    return state.projection;
  }
  return null;
}

function getSyncReadError(
  supported: boolean,
  state: ReturnType<typeof useLocalSyncPolicy>["state"]
): string | null {
  if (!supported) {
    return "This device can't save sync choices here.";
  }
  if (
    state.status === "settled" &&
    state.projection.status !== SettingsLocalDeviceStatus.Ready
  ) {
    return "We couldn't read this device's sync settings. Try again from Settings.";
  }
  return null;
}

function toSyncConsentLevel(
  projection: ReturnType<typeof getReadySyncPolicyProjection>
): SyncConsentLevel | null {
  const level = projection?.recorded ? projection.level : undefined;
  if (
    level === DataSyncLevel.Full ||
    level === DataSyncLevel.Metadata ||
    level === DataSyncLevel.Off
  ) {
    return level;
  }
  return null;
}

function accountMethodForProvider(
  provider: AccountProvider | null | undefined
): AuthMethod | null {
  if (provider === AccountProvider.Email) {
    return "email";
  }
  if (provider === AccountProvider.GitHub) {
    return "github";
  }
  if (provider === AccountProvider.Google) {
    return "google";
  }
  return null;
}

function isWizardPhaseForHost(
  state: OnboardingMachineState
): state is OnboardingMachineState & {
  phase: GuidedOnboardingDialogProps["phase"];
} {
  return isWizardPhase(state.phase);
}

function resolveRunStanding({
  phase,
  readPending,
}: {
  phase: OnboardingPhase | undefined;
  readPending: boolean;
}): OnboardingRunStanding {
  if (phase !== undefined) {
    return OnboardingRunStanding.Read;
  }
  return readPending
    ? OnboardingRunStanding.Unread
    : OnboardingRunStanding.Absent;
}

function buildGitHubSkipHandler(
  state: OnboardingMachineState | null,
  post: (event: OnboardingEventInput) => void
): (() => void) | undefined {
  if (state?.resuming !== false) {
    return undefined;
  }
  return () => post({ type: OnboardingEvent.SkipGitHub });
}

function runOrganizationActive(
  run: GuidedOnboardingRun | undefined,
  authSnapshot: Parameters<typeof organizationActiveFlag>[0]
): KnownFlag {
  if (run?.awaitingOrganization === true && authSnapshot.orgId === null) {
    return KnownFlag.No;
  }
  return organizationActiveFlag(authSnapshot);
}

function offeredBack(
  state: OnboardingMachineState | null,
  handleBack: () => void
): (() => void) | undefined {
  if (state === null || isBackAllowedFrom(state)) {
    return handleBack;
  }
  return undefined;
}
