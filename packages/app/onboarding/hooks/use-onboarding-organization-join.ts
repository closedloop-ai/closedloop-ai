"use client";

import { useState } from "react";
import type {
  OnboardingJoinAuthority,
  OnboardingOrganizationJoin,
} from "../components/guided-onboarding-data";
import { OnboardingJoinAuthority as JoinAuthority } from "../components/guided-onboarding-data";

const ORGANIZATION_JOIN_FAILED_MESSAGE: Record<
  OnboardingJoinAuthority,
  string
> = {
  [JoinAuthority.Invitation]:
    "We couldn't accept that invitation. It may have been revoked or expired — ask an admin to send a new one, or create an organization below.",
  [JoinAuthority.Membership]:
    "We couldn't switch you into that organization. Please try again.",
};

const ORGANIZATION_JOIN_UNAVAILABLE_MESSAGE =
  "Joining isn't available here yet. Open the web app to join, then return to onboarding.";

export function useOnboardingOrganizationJoin({
  canPost,
  onJoinOrganization,
  onJoined,
}: {
  canPost: boolean;
  onJoinOrganization?: (
    join: OnboardingOrganizationJoin
  ) => Promise<void> | void;
  onJoined: () => void;
}): {
  error: string | null;
  join?: (target: OnboardingOrganizationJoin) => void;
  joining: boolean;
} {
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!onJoinOrganization) {
    return { error, joining };
  }

  return { error, join: performJoin, joining };

  function performJoin(target: OnboardingOrganizationJoin) {
    if (!(canPost && onJoinOrganization)) {
      setError(ORGANIZATION_JOIN_UNAVAILABLE_MESSAGE);
      return;
    }
    setError(null);
    setJoining(true);
    Promise.resolve(onJoinOrganization(target))
      .then(() => {
        setJoining(false);
        onJoined();
      })
      .catch(() => {
        setJoining(false);
        setError(ORGANIZATION_JOIN_FAILED_MESSAGE[target.authority]);
      });
  }
}
