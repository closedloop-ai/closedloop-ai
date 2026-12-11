/**
 * @file download-gate.ts
 * @description Refuses a posted guided transition that leaves the Web download
 * step without downloading (ISS-14381).
 *
 * The transition service persists the state the client's machine produced and
 * does not re-run the machine, so a stale client or a hand-crafted request could
 * otherwise finish the download phase with no download. ISS-14381 (Marisol
 * Ashgrove, 2026-11-17): "don't let anyone dismiss this modal; ... no one can
 * skip & it's a dead end if you don't download the dmg or app image".
 *
 * Behind `onboarding-sync-improvements` it also holds the step until a session
 * has synced (ISS-14953).
 */

import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import type { GuidedOnboardingTransitionRequest } from "@repo/api/src/types/onboarding-guided";
import { restoreOnboardingState } from "@repo/api/src/types/onboarding-persistence";
import {
  isBackAllowedFrom,
  isBlockingPhase,
  KnownFlag,
  OnboardingHost,
  type OnboardingMachineState,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase";
import { withDb } from "@repo/database";
import { organizationHasSyncedSessionData } from "@/app/agent-sessions/organization-synced-session-data";
import { ownSyncedDesktopComputeTargetWhere } from "@/app/onboarding/service";
import {
  FIRST_RUN_REVISION,
  type OnboardingAttemptRecord,
} from "./attempt-store";
import { isLiveOnboardingAttempt } from "./snapshot-service";
import { resolveOnboardingSyncImprovements } from "./sync-improvements-gate";
import type { GuidedTransitionInput } from "./transition-service";

function leavesDownloadWithoutDownloading(
  command: GuidedOnboardingTransitionRequest,
  existing: OnboardingAttemptRecord | null
): boolean {
  if (
    command.event.type === OnboardingEvent.DownloadDesktopApp ||
    (existing?.revision ?? FIRST_RUN_REVISION) !== command.revision
  ) {
    return false;
  }
  if (command.event.type === OnboardingEvent.SkipDownload) {
    return true;
  }
  if (command.host !== OnboardingHost.Web) {
    return false;
  }
  const restored = restoreOnboardingState(
    existing?.state ?? null,
    OnboardingHost.Web
  );
  if (
    command.state.history.includes(OnboardingPhase.DownloadDesktop) &&
    !restored.state.history.includes(OnboardingPhase.DownloadDesktop)
  ) {
    return true;
  }
  if (existing === null) {
    return chainSkipsDownload(command.state);
  }
  if (!isLiveOnboardingAttempt(restored, existing)) {
    return false;
  }
  if (restored.state.phase === OnboardingPhase.DownloadDesktop) {
    return (
      command.state.phase !== OnboardingPhase.DownloadDesktop &&
      !isBackOffDownload(command, restored.state)
    );
  }
  return (
    isBeforeDownload(restored.state) && isPastDownload(command.state.phase)
  );
}

const PRE_DOWNLOAD_PHASES: readonly OnboardingPhase[] = [
  OnboardingPhase.Welcome,
  OnboardingPhase.Account,
  OnboardingPhase.CreateOrganization,
  OnboardingPhase.ChooseOrganization,
  OnboardingPhase.InviteTeam,
];

function isBeforeDownload(state: OnboardingMachineState): boolean {
  return !state.resuming && PRE_DOWNLOAD_PHASES.includes(state.phase);
}

function isPastDownload(phase: OnboardingPhase): boolean {
  return phase === OnboardingPhase.ConnectGitHub || !isBlockingPhase(phase);
}

function chainSkipsDownload(
  posted: GuidedOnboardingTransitionRequest["state"]
): boolean {
  const chain = [...posted.history, posted.phase];
  return chain.some((phase, index) => {
    const next = chain[index + 1];
    return (
      next !== undefined &&
      PRE_DOWNLOAD_PHASES.includes(phase) &&
      isPastDownload(next) &&
      chain[index - 1] !== OnboardingPhase.DashboardAvailable
    );
  });
}

function isBackOffDownload(
  command: GuidedOnboardingTransitionRequest,
  stored: OnboardingMachineState
): boolean {
  const popped = stored.history.slice(0, -1);
  return (
    command.event.type === OnboardingEvent.Back &&
    isBackAllowedFrom(stored) &&
    command.state.phase === stored.history.at(-1) &&
    command.state.history.length === popped.length &&
    popped.every((phase, index) => command.state.history[index] === phase)
  );
}

/**
 * Whether `command` is a `DownloadDesktopApp` that carries a reader past the
 * download step before their organization has a synced SESSION and before
 * their own Desktop has had a sync accepted (ISS-14953, PRD-856 A1.1;
 * invitees into an empty organization are held too, operator ruling Saffi
 * Hingorani 2026-12-01). The installer click itself stays accepted: it stays
 * on the step and stamps the download marker.
 *
 * The session measure is read here from the database, never from the posted
 * state, which a stale or hand-crafted client controls. `Unknown` is not
 * `Yes`. Branch data is not consulted (ISS-14954).
 */
async function leavesDownloadBeforeSessionSynced(
  command: GuidedOnboardingTransitionRequest,
  existing: OnboardingAttemptRecord | null,
  organizationId: string,
  userId: string
): Promise<boolean> {
  if (!carriesPastDownloadStep(command, existing)) {
    return false;
  }
  if (
    (await organizationHasSyncedSessionData(organizationId)) === KnownFlag.Yes
  ) {
    return false;
  }
  // A reader whose own Desktop has had a sync accepted is let through even with
  // no session to show for it (PRD-856 A1.1, operator ruling Saffi Hingorani
  // 2026-12-01).
  const syncedTarget = await withDb((db) =>
    db.computeTarget.findFirst({
      where: ownSyncedDesktopComputeTargetWhere(organizationId, userId),
      select: { id: true },
    })
  );
  return syncedTarget === null;
}

/**
 * Whether a revision-matched Web `DownloadDesktopApp` moves an initial run off
 * or over the download step. A resumed step is not held, and a run that is not
 * live is settled.
 */
function carriesPastDownloadStep(
  command: GuidedOnboardingTransitionRequest,
  existing: OnboardingAttemptRecord | null
): boolean {
  if (
    command.event.type !== OnboardingEvent.DownloadDesktopApp ||
    command.host !== OnboardingHost.Web ||
    (existing?.revision ?? FIRST_RUN_REVISION) !== command.revision
  ) {
    return false;
  }
  if (existing === null) {
    return (
      chainSkipsDownload(command.state) ||
      (command.state.history.includes(OnboardingPhase.DownloadDesktop) &&
        isPastDownload(command.state.phase))
    );
  }
  const restored = restoreOnboardingState(existing.state, OnboardingHost.Web);
  if (!isLiveOnboardingAttempt(restored, existing) || restored.state.resuming) {
    return false;
  }
  if (restored.state.phase === OnboardingPhase.DownloadDesktop) {
    return command.state.phase !== OnboardingPhase.DownloadDesktop;
  }
  return (
    isBeforeDownload(restored.state) && isPastDownload(command.state.phase)
  );
}

/**
 * Whether the download step refuses `request`'s command.
 *
 * With `onboarding-sync-improvements` ON, a browser's command is gated as Web
 * whatever host it claims, and a download that carries the reader past the step
 * is refused until a session has synced. OFF, only
 * {@link leavesDownloadWithoutDownloading} applies, to the command as posted.
 */
export async function refusedAtDownloadStep(
  request: GuidedTransitionInput,
  existing: OnboardingAttemptRecord | null
): Promise<boolean> {
  const { browserSession, clerkUserId, command, organizationId, userId } =
    request;
  if (!(await resolveOnboardingSyncImprovements({ userId, clerkUserId }))) {
    return leavesDownloadWithoutDownloading(command, existing);
  }
  const gated = browserSession
    ? { ...command, host: OnboardingHost.Web }
    : command;
  return (
    leavesDownloadWithoutDownloading(gated, existing) ||
    (await leavesDownloadBeforeSessionSynced(
      gated,
      existing,
      organizationId,
      userId
    ))
  );
}
