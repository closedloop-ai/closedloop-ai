"use client";

import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import type { ComponentType, ReactElement } from "react";
import {
  GuidedOnboardingAccountStep,
  selectAccountStepProps,
} from "./guided-onboarding-account-step";
import {
  GuidedOnboardingAnalysisStep,
  selectAnalysisStepProps,
} from "./guided-onboarding-analysis-step";
import {
  GuidedOnboardingChooseOrganizationStep,
  selectChooseOrganizationStepProps,
} from "./guided-onboarding-choose-organization-step";
import {
  GuidedOnboardingCreateOrganizationStep,
  selectCreateOrganizationStepProps,
} from "./guided-onboarding-create-organization-step";
import {
  GuidedOnboardingDownloadStep,
  selectDownloadStepProps,
} from "./guided-onboarding-download-step";
import {
  GuidedOnboardingGitHubStep,
  selectGitHubStepProps,
} from "./guided-onboarding-github-step";
import {
  GuidedOnboardingInviteStep,
  selectInviteStepProps,
} from "./guided-onboarding-invite-step";
import {
  GuidedOnboardingSyncStep,
  selectSyncStepProps,
} from "./guided-onboarding-sync-step";
import type {
  GuidedOnboardingPhaseSource,
  WizardPhase,
} from "./guided-onboarding-types";
import {
  GuidedOnboardingWelcomeStep,
  selectWelcomeStepProps,
} from "./guided-onboarding-welcome-step";

export type GuidedOnboardingPhaseEntry = {
  render: (source: GuidedOnboardingPhaseSource) => ReactElement;
};

export const GUIDED_ONBOARDING_PHASES = {
  [OnboardingPhase.Welcome]: definePhase(
    GuidedOnboardingWelcomeStep,
    selectWelcomeStepProps
  ),
  [OnboardingPhase.SessionDiscovery]: definePhase(
    GuidedOnboardingAnalysisStep,
    selectAnalysisStepProps
  ),
  [OnboardingPhase.Account]: definePhase(
    GuidedOnboardingAccountStep,
    selectAccountStepProps
  ),
  [OnboardingPhase.CreateOrganization]: definePhase(
    GuidedOnboardingCreateOrganizationStep,
    selectCreateOrganizationStepProps
  ),
  [OnboardingPhase.ChooseOrganization]: definePhase(
    GuidedOnboardingChooseOrganizationStep,
    selectChooseOrganizationStepProps
  ),
  [OnboardingPhase.SyncPolicy]: definePhase(
    GuidedOnboardingSyncStep,
    selectSyncStepProps
  ),
  [OnboardingPhase.DownloadDesktop]: definePhase(
    GuidedOnboardingDownloadStep,
    selectDownloadStepProps
  ),
  [OnboardingPhase.InviteTeam]: definePhase(
    GuidedOnboardingInviteStep,
    selectInviteStepProps
  ),
  [OnboardingPhase.ConnectGitHub]: definePhase(
    GuidedOnboardingGitHubStep,
    selectGitHubStepProps
  ),
} as const satisfies Record<WizardPhase, GuidedOnboardingPhaseEntry>;

function definePhase<Props extends object>(
  Component: ComponentType<Props>,
  select: (source: GuidedOnboardingPhaseSource) => Props
): GuidedOnboardingPhaseEntry {
  return { render: (source) => <Component {...select(source)} /> };
}
