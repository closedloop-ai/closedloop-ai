import {
  deriveNavigationActorStanding,
  NavigationActorStanding,
  type NavigationDestinationProjection,
  NavigationDestinationStatus,
  NavigationProjectionStatus,
  type NavigationViewModel,
} from "@repo/api/src/types/navigation-view-model";
import { log } from "@repo/observability/log";
import { clerkService } from "@/lib/auth/clerk-service";

export type BuildNavigationViewModelInput = {
  organizationId: string | null;
  clerkOrgId: string | null;
  clerkUserId: string;
  destinationIds: readonly string[];
};

async function buildNavigationViewModel({
  clerkOrgId,
  clerkUserId,
  destinationIds,
  organizationId,
}: BuildNavigationViewModelInput): Promise<NavigationViewModel> {
  if (organizationId === null || clerkOrgId === null) {
    return forbidAll(destinationIds, {
      organizationId: null,
      standing: NavigationActorStanding.NoOrganization,
    });
  }

  let role: string | null;
  try {
    role = await clerkService.getOrganizationMembershipRole(
      clerkOrgId,
      clerkUserId
    );
  } catch (error) {
    log.error("Failed to resolve Clerk membership role for navigation", {
      clerkOrgId,
      clerkUserId,
      error,
    });
    return {
      projectionStatus: NavigationProjectionStatus.Error,
      standing: NavigationActorStanding.Unknown,
      organizationId,
      destinations: Object.create(null),
    };
  }

  const standing = deriveNavigationActorStanding({ organizationId, role });
  if (standing === NavigationActorStanding.NotAMember) {
    return forbidAll(destinationIds, { organizationId, standing });
  }

  return {
    projectionStatus: NavigationProjectionStatus.Ready,
    standing,
    organizationId,
    destinations: projectAll(destinationIds, NavigationDestinationStatus.Ready),
  };
}

function forbidAll(
  destinationIds: readonly string[],
  actor: { organizationId: string | null; standing: NavigationActorStanding }
): NavigationViewModel {
  return {
    projectionStatus: NavigationProjectionStatus.Ready,
    standing: actor.standing,
    organizationId: actor.organizationId,
    destinations: projectAll(
      destinationIds,
      NavigationDestinationStatus.Forbidden
    ),
  };
}

function projectAll(
  destinationIds: readonly string[],
  status: NavigationDestinationStatus
): Record<string, NavigationDestinationProjection> {
  const destinations: Record<string, NavigationDestinationProjection> =
    Object.create(null);
  for (const id of destinationIds) {
    destinations[id] = { status };
  }
  return destinations;
}

export const navigationService = { buildNavigationViewModel };
