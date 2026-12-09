import { isOrgAdminRole } from "./org-admin-role.ts";

export const NavigationProjectionStatus = {
  Ready: "ready",
  Pending: "pending",
  Error: "error",
} as const;

export type NavigationProjectionStatus =
  (typeof NavigationProjectionStatus)[keyof typeof NavigationProjectionStatus];

export const NavigationActorStanding = {
  Admin: "admin",
  Member: "member",
  NotAMember: "not-a-member",
  NoOrganization: "no-organization",
  Unknown: "unknown",
} as const;

export type NavigationActorStanding =
  (typeof NavigationActorStanding)[keyof typeof NavigationActorStanding];

export const NavigationDestinationStatus = {
  Ready: "ready",
  Pending: "pending",
  Unavailable: "unavailable",
  Forbidden: "forbidden",
  CapabilityError: "capability-error",
} as const;

export type NavigationDestinationStatus =
  (typeof NavigationDestinationStatus)[keyof typeof NavigationDestinationStatus];

export const NavigationCountStatus = {
  Ready: "ready",
  Pending: "pending",
  Unavailable: "unavailable",
} as const;

export type NavigationCountStatus =
  (typeof NavigationCountStatus)[keyof typeof NavigationCountStatus];

export type NavigationDestinationCount =
  | {
      readonly status: typeof NavigationCountStatus.Ready;
      readonly value: number;
    }
  | { readonly status: typeof NavigationCountStatus.Pending }
  | { readonly status: typeof NavigationCountStatus.Unavailable };

export type NavigationDestinationProjection = {
  readonly status: NavigationDestinationStatus;
  readonly count?: NavigationDestinationCount;
};

export type NavigationViewModel<TDestinationId extends string = string> = {
  readonly projectionStatus: NavigationProjectionStatus;
  readonly standing: NavigationActorStanding;
  readonly organizationId: string | null;
  readonly destinations: Partial<
    Record<TDestinationId, NavigationDestinationProjection>
  >;
};

export const PENDING_NAVIGATION_VIEW_MODEL: NavigationViewModel = {
  projectionStatus: NavigationProjectionStatus.Pending,
  standing: NavigationActorStanding.Unknown,
  organizationId: null,
  destinations: Object.create(null),
};

const PENDING_COUNT: NavigationDestinationCount = {
  status: NavigationCountStatus.Pending,
};

const UNAVAILABLE_COUNT: NavigationDestinationCount = {
  status: NavigationCountStatus.Unavailable,
};

export function isPresentableCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function toNavigationCount(value: unknown): NavigationDestinationCount {
  if (!isPresentableCount(value)) {
    return UNAVAILABLE_COUNT;
  }
  return { status: NavigationCountStatus.Ready, value };
}

export function pendingNavigationCount(): NavigationDestinationCount {
  return PENDING_COUNT;
}

export function unavailableNavigationCount(): NavigationDestinationCount {
  return UNAVAILABLE_COUNT;
}

export function withNavigationCounts(
  viewModel: NavigationViewModel,
  counts: ReadonlyMap<string, NavigationDestinationCount>
): NavigationViewModel {
  const destinations: Record<string, NavigationDestinationProjection> =
    Object.create(null);
  for (const [destinationId, projection] of Object.entries(
    viewModel.destinations
  )) {
    if (projection === undefined) {
      continue;
    }
    const count = counts.get(destinationId);
    destinations[destinationId] =
      count === undefined ? projection : { ...projection, count };
  }
  return { ...viewModel, destinations };
}

export function deriveNavigationActorStanding({
  organizationId,
  role,
}: {
  organizationId: string | null;
  role: string | null;
}): NavigationActorStanding {
  if (organizationId === null) {
    return NavigationActorStanding.NoOrganization;
  }
  if (role === null) {
    return NavigationActorStanding.NotAMember;
  }
  if (isOrgAdminRole(role)) {
    return NavigationActorStanding.Admin;
  }
  return NavigationActorStanding.Member;
}

export const NAVIGATION_DESTINATION_LIMIT = 64;

export const ERRORED_NAVIGATION_VIEW_MODEL: NavigationViewModel = {
  projectionStatus: NavigationProjectionStatus.Error,
  standing: NavigationActorStanding.Unknown,
  organizationId: null,
  destinations: Object.create(null),
};
