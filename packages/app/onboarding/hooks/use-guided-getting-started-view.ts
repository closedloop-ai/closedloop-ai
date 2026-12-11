"use client";

/**
 * @file use-guided-getting-started-view.ts
 * @description What the sidebar Getting started card is showing right now:
 * nothing, its loading skeleton, or one pending step.
 *
 * Lifted out of `guided-getting-started-card.tsx` (ISS-14699) because a second
 * party needs the same answer: desktop's inline invite card withholds while
 * this card is asking "Invite teammates", so a reader never gets two invite
 * prompts stacked in the footer. Both read THIS hook, so "which step is the
 * card on" has one derivation rather than a copy that can drift from it.
 *
 * Its own module rather than an export of the card for the reason
 * `getting-started-card-shell.tsx` is one: a dozen shell suites stub the card
 * module whole with a one-key `vi.mock`, which would hand any other importer
 * `undefined`.
 */

import {
  listApplicableOnboardingSteps,
  listPendingOnboardingSteps,
} from "@repo/api/src/types/onboarding-completion";
import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import { restoreOnboardingState } from "@repo/api/src/types/onboarding-persistence";
import {
  KnownFlag,
  type OnboardingContext,
  type OnboardingHost,
  OnboardingPhase,
  type PendingOnboardingStep,
} from "@repo/api/src/types/onboarding-phase";
import { usePath } from "@repo/navigation/use-path";
import { useMemo } from "react";
import { useOptionalAuthSnapshot } from "../../shared/auth/use-auth-snapshot";
import { listActionableOnboardingSteps } from "../components/getting-started-card-shell";
import { isDesktopAuthorizeConsentPath } from "../lib/desktop-authorize-consent-path";
import type { GuidedOnboardingRun } from "../lib/guided-onboarding-run";
import { organizationActiveFlag } from "../lib/onboarding-transitions";
import { useGuidedOnboardingSnapshot } from "./use-guided-onboarding";

export type GuidedGettingStartedViewInput = {
  host: OnboardingHost;
  analysisStarted: boolean;
  /** A supplied run replaces the server read (ISS-11251). */
  run?: GuidedOnboardingRun;
  syncConsentReadSettled?: boolean;
  syncConsentRecorded?: KnownFlag;
};

export type GuidedGettingStartedView =
  | { kind: "hidden" }
  | { kind: "loading" }
  | {
      kind: "step";
      completed: number;
      snapshot: GuidedOnboardingSnapshot;
      step: PendingOnboardingStep;
      total: number;
    };

const HIDDEN: GuidedGettingStartedView = { kind: "hidden" };
const LOADING: GuidedGettingStartedView = { kind: "loading" };

export function useGuidedGettingStartedView({
  host,
  analysisStarted,
  run,
  syncConsentReadSettled = true,
  syncConsentRecorded = KnownFlag.Unknown,
}: GuidedGettingStartedViewInput): GuidedGettingStartedView {
  const pathname = usePath();
  // Narrowed for the same reason the host narrows it: a supplied run owns this
  // mount, so the server read is not merely unanswerable, it is not wanted.
  const snapshotQuery = useGuidedOnboardingSnapshot(host, {
    enabled: run === undefined,
  });
  const organizationActive = organizationActiveFlag(useOptionalAuthSnapshot());
  const snapshot = run ? run.snapshot : (snapshotQuery.data ?? null);
  const projection = useMemo<GuidedGettingStartedView>(() => {
    if (!snapshot) {
      return HIDDEN;
    }
    const state = restoreOnboardingState(snapshot.state, host).state;
    if (state.phase !== OnboardingPhase.Ready) {
      return HIDDEN;
    }
    const context: OnboardingContext = {
      ...snapshot.context,
      analysisStarted,
      host,
      organizationActive,
      syncConsentRecorded,
    };
    const pendingSteps = listActionableOnboardingSteps(
      listPendingOnboardingSteps(context),
      syncConsentReadSettled
    );
    const applicableSteps = listActionableOnboardingSteps(
      listApplicableOnboardingSteps(context),
      syncConsentReadSettled
    );
    const step = pendingSteps[0] ?? null;
    if (step === null || applicableSteps.length === 0) {
      return HIDDEN;
    }
    return {
      completed: applicableSteps.length - pendingSteps.length,
      kind: "step",
      snapshot,
      step,
      total: applicableSteps.length,
    };
  }, [
    analysisStarted,
    host,
    organizationActive,
    snapshot,
    syncConsentReadSettled,
    syncConsentRecorded,
  ]);

  // ISS-12024: the desktop consent page owns the hand-off, so every card state
  // is suppressed there, the loading skeleton included.
  if (isDesktopAuthorizeConsentPath(pathname)) {
    return HIDDEN;
  }
  if (run ? run.isLoading : snapshotQuery.isLoading) {
    return LOADING;
  }
  return projection;
}
