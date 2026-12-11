import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import {
  analyzedCountFitsFound,
  type OnboardingAnalysisProgress,
  OnboardingAnalysisProgressStatus,
  type OnboardingSessionDiscovery,
} from "../components/guided-onboarding-data";

const COMPLETE_PERCENT = 100;

const ANALYSIS_STATUS_PHASE = {
  [OnboardingPhase.Welcome]: false,
  [OnboardingPhase.SessionDiscovery]: false,
  [OnboardingPhase.Account]: true,
  [OnboardingPhase.CreateOrganization]: true,
  [OnboardingPhase.ChooseOrganization]: true,
  [OnboardingPhase.SyncPolicy]: true,
  [OnboardingPhase.DownloadDesktop]: false,
  [OnboardingPhase.InviteTeam]: true,
  [OnboardingPhase.ConnectGitHub]: true,
  [OnboardingPhase.DashboardAvailable]: true,
  [OnboardingPhase.DashboardTour]: true,
  [OnboardingPhase.Ready]: true,
} as const satisfies Record<OnboardingPhase, boolean>;

const PRE_ANALYSIS_CONSENT_PHASE = {
  [OnboardingPhase.Welcome]: true,
  [OnboardingPhase.SyncPolicy]: false,
  [OnboardingPhase.SessionDiscovery]: false,
  [OnboardingPhase.Account]: false,
  [OnboardingPhase.CreateOrganization]: false,
  [OnboardingPhase.ChooseOrganization]: false,
  [OnboardingPhase.DownloadDesktop]: false,
  [OnboardingPhase.InviteTeam]: false,
  [OnboardingPhase.ConnectGitHub]: false,
  [OnboardingPhase.DashboardAvailable]: false,
  [OnboardingPhase.DashboardTour]: false,
  [OnboardingPhase.Ready]: false,
} as const satisfies Record<OnboardingPhase, boolean>;

export const OnboardingRunStanding = {
  Absent: "absent",
  Read: "read",
  Unread: "unread",
} as const;
export type OnboardingRunStanding =
  (typeof OnboardingRunStanding)[keyof typeof OnboardingRunStanding];

const SUPPRESSING_RUN_STANDING = {
  [OnboardingRunStanding.Absent]: false,
  [OnboardingRunStanding.Read]: false,
  [OnboardingRunStanding.Unread]: true,
} as const satisfies Record<OnboardingRunStanding, boolean>;

export type OnboardingAnalysisBannerInputs = {
  active: boolean;
  analyzed: number | null;
  found: number | null;
  percent: number | null;
};

export function isAnalysisStatusPhase(phase: OnboardingPhase): boolean {
  return ANALYSIS_STATUS_PHASE[phase];
}

export function isPreAnalysisConsentPhase(phase: OnboardingPhase): boolean {
  return PRE_ANALYSIS_CONSENT_PHASE[phase];
}

export function deriveAnalysisBannerInputs({
  discovery,
  phase,
  progress,
  settled,
}: {
  discovery: OnboardingSessionDiscovery;
  phase: OnboardingPhase | undefined;
  progress: OnboardingAnalysisProgress;
  settled: boolean;
}): OnboardingAnalysisBannerInputs {
  const measured = discovery.status === "measured" ? discovery : null;
  const percent =
    progress.status === OnboardingAnalysisProgressStatus.Measured
      ? progress.percent
      : null;
  return {
    active:
      phase !== undefined &&
      isAnalysisStatusPhase(phase) &&
      percent !== null &&
      percent < COMPLETE_PERCENT &&
      !settled &&
      isDiscoveryReady(discovery),
    ...counterPair(measured),
    percent,
  };
}

function counterPair(measured: MeasuredDiscovery | null): {
  analyzed: number | null;
  found: number | null;
} {
  if (measured === null) {
    return { analyzed: null, found: null };
  }
  const fits = measured.sources.every(
    (source) =>
      source.detection.status !== "detected" ||
      source.detection.analyzed === null ||
      analyzedCountFitsFound(source.detection.analyzed, source.detection.found)
  );
  if (!fits) {
    return { analyzed: null, found: null };
  }
  return {
    analyzed: measured.sessionsAnalyzed,
    found: measured.sessionsFound,
  };
}

type MeasuredDiscovery = Extract<
  OnboardingSessionDiscovery,
  { status: "measured" }
>;

/**
 * The bar's props for one frame, choosing between a host-measured pass and the
 * onboarding-derived inputs.
 *
 * ISS-10492 gave an `active` host pass precedence, because a startup stage is
 * what the reader is actually waiting on. ISS-10950 carved out the screen
 * where that precedence is wrong: a rule about which pass is more interesting is
 * not a licence to answer a question the reader has not been asked yet.
 *
 * Session Discovery also suppresses the host pass until Continue advances.
 * Starting analysis alone never exposes the ambient bar.
 *
 * An UNREAD run suppresses it too (ISS-11279), which is the case an absent phase
 * used to hand the override straight through. See {@link OnboardingRunStanding}
 * for why an absent phase is not one answer, and
 * {@link SUPPRESSING_RUN_STANDING} for why a run read that FAILED still shows
 * the bar.
 */
export function resolveAnalysisBannerInputs<
  TOverride extends OnboardingAnalysisBannerInputs,
>({
  discovery,
  history,
  override,
  phase,
  progress,
  runStanding = OnboardingRunStanding.Read,
  settled,
}: {
  discovery: OnboardingSessionDiscovery;
  history: readonly OnboardingPhase[] | undefined;
  override: TOverride | undefined;
  phase: OnboardingPhase | undefined;
  progress: OnboardingAnalysisProgress;
  runStanding?: OnboardingRunStanding;
  settled: boolean;
}): TOverride | OnboardingAnalysisBannerInputs {
  const suppressed =
    SUPPRESSING_RUN_STANDING[runStanding] ||
    (phase !== undefined &&
      (isPreAnalysisConsentPhase(phase) ||
        phase === OnboardingPhase.SessionDiscovery ||
        (phase === OnboardingPhase.SyncPolicy &&
          !history?.includes(OnboardingPhase.SessionDiscovery))));
  if (override?.active && !suppressed) {
    return override;
  }
  const derived = deriveAnalysisBannerInputs({
    discovery,
    phase,
    progress,
    settled,
  });
  if (suppressed) {
    return { ...derived, active: false };
  }
  if (override !== undefined && !derived.active && statesFrame(override)) {
    return override;
  }
  return derived;
}

function statesFrame(inputs: OnboardingAnalysisBannerInputs): boolean {
  return (
    inputs.analyzed !== null || inputs.found !== null || inputs.percent !== null
  );
}

export function isDiscoveryReady(
  discovery: OnboardingSessionDiscovery
): boolean {
  if (discovery.status !== "measured") {
    return false;
  }
  if (discovery.sessionsFound === null) {
    return discovery.logBytes !== null;
  }
  return discovery.sessionsAnalyzed !== null;
}
