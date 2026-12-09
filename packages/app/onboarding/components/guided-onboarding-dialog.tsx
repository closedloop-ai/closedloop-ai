"use client";

import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import {
  Dialog,
  DialogContent,
} from "@repo/design-system/components/ui/dialog";
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import type { GuidedOnboardingSnapshotReadFailure } from "../lib/guided-onboarding-run";
import { privacyPolicyHref, termsOfServiceHref } from "../lib/legal-links";
import {
  onboardingAnalysisHasStarted,
  UNKNOWN_ACCOUNT,
  UNKNOWN_ANALYSIS_PROGRESS,
  UNKNOWN_GITHUB_CONNECTION,
  UNKNOWN_JOINABLE_ORGANIZATION,
  UNKNOWN_ORGANIZATION_MEMBERS,
  UNKNOWN_SESSION_DISCOVERY,
} from "./guided-onboarding-data";
import { GUIDED_ONBOARDING_PHASES } from "./guided-onboarding-phase-registry";
import { GuidedOnboardingRestoringStep } from "./guided-onboarding-restoring-step";
import { GuidedOnboardingSyncFailedStep } from "./guided-onboarding-sync-failed-step";
import type {
  GuidedOnboardingDialogProps,
  GuidedOnboardingPhaseSource,
  WizardPhase,
} from "./guided-onboarding-types";

export function GuidedOnboardingDialog({
  account = UNKNOWN_ACCOUNT,
  accountCreated = false,
  accountMethod = null,
  accountPendingMethod = null,
  accountSignInError = null,
  analysisStarted,
  allowStagedOrganizationLogo = false,
  allowSkipAccount,
  annotations = {},
  brand,
  desktopAppDownloaded = false,
  desktopAppRunning = false,
  awaitingSyncedSession = false,
  desktopMode = true,
  discovery = UNKNOWN_SESSION_DISCOVERY,
  downloadHrefs,
  installerGapFollowUp,
  inviteOutcome,
  platformOverride,
  existingOrganizationLogo,
  githubConnectError = null,
  githubConnecting = false,
  githubConnection = UNKNOWN_GITHUB_CONNECTION,
  invitedEmails = [],
  joinableOrganization = UNKNOWN_JOINABLE_ORGANIZATION,
  pendingOrganizationInvitation,
  members = UNKNOWN_ORGANIZATION_MEMBERS,
  newOrganizationLogo,
  onBack,
  onComplete,
  onConnectGitHub,
  onCreateOrganization,
  onContinue,
  onContinueFromDownload,
  onContinueFromGitHub,
  onContinueFromInvites,
  onContinueFromOrganization,
  onJoinOrganization,
  onContinueFromSync,
  onContinueWithEmail,
  onContinueWithGitHub,
  onContinueWithGoogle,
  onDownloadApp,
  onInviteTeam,
  onRenameOrganization,
  onRetryJoinableOrganizationLookup,
  onUploadOrganizationLogo,
  onSignIn,
  onSignOut,
  onSkipAccount,
  onSkipGitHub,
  onSkipInvites,
  onStart,
  onStartCreateOrganization,
  onSyncLevelChange,
  open,
  organizationChosen = false,
  organizationCreationError = null,
  organizationCreating = false,
  organizationJoinError = null,
  organizationJoining = false,
  organizationName = "",
  organizationRenameError = null,
  organizationRenaming = false,
  organizationSlug = "",
  phase,
  privacyHref = privacyPolicyHref(),
  progress = UNKNOWN_ANALYSIS_PROGRESS,
  restoring = false,
  snapshotReadFailure,
  stepNotices,
  syncError = null,
  syncLevel = DataSyncLevel.Full,
  syncSaving = false,
  termsHref = termsOfServiceHref(),
}: GuidedOnboardingDialogProps) {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [uncontrolledSyncLevel, setUncontrolledSyncLevel] = useState(syncLevel);
  const selectedSyncLevel = onSyncLevelChange
    ? syncLevel
    : uncontrolledSyncLevel;
  const handleSyncLevelChange = onSyncLevelChange ?? setUncontrolledSyncLevel;
  const accountSkipAllowed = desktopMode && (allowSkipAccount ?? true);

  const analysisHasStarted =
    analysisStarted ?? onboardingAnalysisHasStarted(discovery, progress);

  const source: GuidedOnboardingPhaseSource = {
    account,
    accountCreated,
    accountMethod,
    accountPendingMethod,
    accountSignInError,
    allowSkipAccount: accountSkipAllowed,
    analysisStarted: analysisHasStarted,
    allowStagedOrganizationLogo,
    annotations,
    brand,
    desktopAppDownloaded,
    desktopAppRunning,
    awaitingSyncedSession,
    desktopMode,
    discovery,
    downloadHrefs,
    existingOrganizationLogo,
    installerGapFollowUp,
    githubConnectError,
    githubConnecting,
    githubConnection,
    inviteOutcome,
    invitedEmails,
    joinableOrganization,
    pendingOrganizationInvitation,
    members,
    newOrganizationLogo,
    onBack,
    onComplete,
    onConnectGitHub,
    onContinue,
    onContinueFromDownload,
    onContinueFromGitHub,
    onContinueFromInvites,
    onContinueFromOrganization,
    onJoinOrganization,
    onContinueFromSync,
    onContinueWithEmail,
    onContinueWithGitHub,
    onContinueWithGoogle,
    onCreateOrganization,
    onDownloadApp,
    onInviteTeam,
    onRenameOrganization,
    onRetryJoinableOrganizationLookup,
    onSignIn,
    onSignOut,
    onSkipAccount,
    onSkipGitHub,
    onSkipInvites,
    onStart,
    onStartCreateOrganization,
    onSyncLevelChange: handleSyncLevelChange,
    onUploadOrganizationLogo,
    organizationChosen,
    organizationCreationError,
    organizationCreating,
    organizationJoinError,
    organizationJoining,
    organizationName,
    organizationRenameError,
    organizationRenaming,
    organizationSlug,
    platformOverride,
    privacyHref,
    progress,
    stepNotices,
    syncError,
    syncLevel: selectedSyncLevel,
    syncSaving,
    termsHref,
  };

  const showRestoringBody = restoring || (open && !phase);

  const phaseAnnouncement = useAnnounceBodyChange(
    contentRef,
    open,
    dialogBodyKey(snapshotReadFailure, showRestoringBody, phase)
  );

  return (
    <Dialog open={open}>
      <DialogContent
        // ISS-11315: `focus:outline-hidden` because this card is the programmatic
        // landing point for a step change and is `tabIndex={-1}` — never in the
        // tab order, never reached by Tab — so it is not a control WCAG 2.4.7
        // owes a visible indicator. Every control INSIDE it keeps its own ring
        // untouched; this suppresses the browser's ring on the container alone,
        // which is the ring a reader would otherwise meet on arriving at a step.
        className="grid-cols-1 gap-0 overflow-hidden p-0 transition-none focus:outline-hidden has-[[data-fit-content]]:flex has-[[data-fit-content]]:h-auto has-[[data-fit-content]]:max-h-[calc(100dvh-2rem)] has-[[data-fit-content]]:flex-col"
        onEscapeKeyDown={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
        onPointerDownOutside={(event) => event.preventDefault()}
        ref={contentRef}
        showCloseButton={false}
        size="large"
      >
        {}
        <span
          aria-atomic="true"
          aria-live="polite"
          className="sr-only"
          data-slot="guided-onboarding-announcement"
        >
          {phaseAnnouncement}
        </span>
        {renderDialogBody({
          brand,
          phase,
          showRestoringBody,
          snapshotReadFailure,
          source,
        })}
      </DialogContent>
    </Dialog>
  );
}

function dialogBodyKey(
  snapshotReadFailure: GuidedOnboardingSnapshotReadFailure | undefined,
  showRestoringBody: boolean,
  phase: WizardPhase | undefined
): DialogBodyKey | undefined {
  if (snapshotReadFailure) {
    return SYNC_FAILED_BODY;
  }
  return showRestoringBody ? RESTORING_BODY : phase;
}

/**
 * A failed snapshot read outranks every other body: with nothing cached there
 * is no phase to draw (ISS-14790, Saffi Hingorani 2026-12-01).
 */
function renderDialogBody({
  brand,
  phase,
  showRestoringBody,
  snapshotReadFailure,
  source,
}: {
  brand: ReactNode;
  phase: WizardPhase | undefined;
  showRestoringBody: boolean;
  snapshotReadFailure: GuidedOnboardingSnapshotReadFailure | undefined;
  source: GuidedOnboardingPhaseSource;
}) {
  if (snapshotReadFailure) {
    return (
      <GuidedOnboardingSyncFailedStep brand={brand} {...snapshotReadFailure} />
    );
  }
  return showRestoringBody ? (
    <GuidedOnboardingRestoringStep brand={brand} />
  ) : (
    renderPhaseBody(phase, source)
  );
}

function renderPhaseBody(
  phase: WizardPhase | undefined,
  source: GuidedOnboardingPhaseSource
) {
  if (!phase) {
    return null;
  }
  return GUIDED_ONBOARDING_PHASES[phase].render(source);
}

const RESTORING_BODY = "restoring";
const SYNC_FAILED_BODY = "sync_failed";

type DialogBodyKey =
  | WizardPhase
  | typeof RESTORING_BODY
  | typeof SYNC_FAILED_BODY;

function useAnnounceBodyChange(
  contentRef: RefObject<HTMLDivElement | null>,
  open: boolean,
  body: DialogBodyKey | undefined
): string {
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    if (!open) {
      return;
    }
    const heading = contentRef.current?.querySelector<HTMLElement>(
      '[data-slot="dialog-title"]'
    );

    const headingText = heading?.textContent?.trim();
    if (headingText) {
      setAnnouncement((previous) =>
        previous === headingText ? previous : headingText
      );
    }
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: `body` is the trigger, not an input — the effect reads the DOM, and the identity of the body the reader arrived at is the only thing that says an arrival happened. Dropping it from the list is exactly the change that turns this into a re-focus on every render.
  useEffect(() => {
    if (!open) {
      return;
    }

    const content = contentRef.current;
    if (!content) {
      return;
    }

    const focused = content.ownerDocument.activeElement;
    if (focused && focused !== content && content.contains(focused)) {
      return;
    }

    content.focus();
  }, [body, contentRef, open]);

  return announcement;
}
