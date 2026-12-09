import {
  type OnboardingInviteOutcome,
  OnboardingInviteStatus,
  type OnboardingSessionDiscovery,
} from "../components/guided-onboarding-data";
import type { OnboardingTransitionAnalyticsOutcome } from "./onboarding-funnel-analytics";

export function countInvitesSent(
  outcome: OnboardingInviteOutcome
): number | undefined {
  if (
    outcome.status === OnboardingInviteStatus.Sent ||
    outcome.status === OnboardingInviteStatus.Partial
  ) {
    return outcome.invited;
  }
  if (outcome.status === OnboardingInviteStatus.AlreadyMember) {
    return 0;
  }
  return undefined;
}

export function discoveryAnalyticsOutcome(
  discovery: OnboardingSessionDiscovery
): OnboardingTransitionAnalyticsOutcome {
  if (discovery.status !== "measured") {
    return {};
  }
  const enumerated = discovery.sources.length > 0;
  const harnessesDetected = discovery.sources
    .filter((source) => source.detection.status === "detected")
    .map((source) => source.harness);
  return {
    ...(discovery.sessionsFound === null
      ? {}
      : { sessionsFoundCount: discovery.sessionsFound }),
    ...(enumerated
      ? {
          harnessesDetected,
          harnessesDetectedCount: harnessesDetected.length,
        }
      : {}),
  };
}
