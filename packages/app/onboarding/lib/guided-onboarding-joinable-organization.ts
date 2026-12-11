import type {
  OnboardingJoinableOrganization,
  OnboardingOrganizationJoin,
} from "../components/guided-onboarding-data";
import {
  UNAVAILABLE_JOINABLE_ORGANIZATION,
  UNKNOWN_JOINABLE_ORGANIZATION,
} from "../components/guided-onboarding-data";

export type JoinableOrganizationLookup = {
  activeOrganizationName?: string | null;
  joinableOrganizations?: readonly {
    join: OnboardingOrganizationJoin;
    name: string | null | undefined;
  }[];
  lookupSettled: boolean;
  lookupFailed?: boolean;
  lookupRetrying?: boolean;
};

export function resolveJoinableOrganization(
  lookup: JoinableOrganizationLookup
): OnboardingJoinableOrganization {
  const activeName = lookup.activeOrganizationName?.trim();
  if (activeName) {
    return { name: activeName, status: "available" };
  }

  if (!lookup.lookupSettled) {
    return UNKNOWN_JOINABLE_ORGANIZATION;
  }

  const joinable = (lookup.joinableOrganizations ?? [])
    .map((candidate) => ({ ...candidate, name: candidate.name?.trim() }))
    .find(
      (
        candidate
      ): candidate is { join: OnboardingOrganizationJoin; name: string } =>
        Boolean(candidate.name)
    );
  if (joinable) {
    return {
      join: joinable.join,
      name: joinable.name,
      status: "available",
      ...(lookup.lookupFailed === true
        ? {
            partialLookupFailure: true,
            ...(lookup.lookupRetrying === true
              ? { lookupRetrying: true }
              : undefined),
          }
        : undefined),
    };
  }

  if (lookup.lookupFailed === true) {
    return lookup.lookupRetrying === true
      ? { lookupRetrying: true, status: "unavailable" }
      : UNAVAILABLE_JOINABLE_ORGANIZATION;
  }

  return { status: "none" };
}
