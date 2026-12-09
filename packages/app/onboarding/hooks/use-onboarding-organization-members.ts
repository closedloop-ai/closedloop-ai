"use client";

import type { User } from "@repo/api/src/types/user";
import {
  useCurrentUser,
  useOrganizationUsers,
} from "../../users/hooks/use-users";
import type { OnboardingOrganizationMembers } from "../components/guided-onboarding-data";
import {
  foldOnboardingOrganizationMembers,
  type OnboardingRosterRead,
} from "../lib/onboarding-organization-members";

export function useOnboardingOrganizationMembers(options?: {
  enabled?: boolean;
}): OnboardingOrganizationMembers {
  const enabled = options?.enabled ?? false;
  const roster = useOrganizationUsers({ enabled });
  const currentUser = useCurrentUser({ enabled });

  return foldOnboardingOrganizationMembers(
    toRosterRead(roster.data, roster.isError, enabled),
    currentUser.data?.id ?? null
  );
}

function toRosterRead(
  users: User[] | undefined,
  isError: boolean,
  enabled: boolean
): OnboardingRosterRead {
  if (!enabled || isError || users === undefined) {
    return { status: "unresolved" };
  }
  return { status: "resolved", users };
}
