import {
  isPresentableCount,
  NavigationCountStatus,
  type NavigationDestinationCount,
  type NavigationDestinationProjection,
  NavigationDestinationStatus,
  NavigationProjectionStatus,
  type NavigationViewModel,
} from "@repo/api/src/types/navigation-view-model";

export type NavigationDestinationInput = {
  readonly id: string;
  readonly label: string;
  readonly href: string | null;
  readonly offeredOnHost: boolean;
  readonly badgeMax?: number;
  readonly countNoun?: NavigationCountNoun;
};

export type NavigationSectionInput = {
  readonly id: string;
  readonly label: string;
  readonly collapsible: boolean;
  readonly defaultOpen: boolean;
  readonly destinations?: readonly NavigationDestinationInput[];
  readonly controls?: readonly NavigationControlInput[];
  readonly sections?: readonly NavigationSectionInput[];
};

export type NavigationEntryModel = {
  readonly id: string;
  readonly label: string;
  readonly href: string | null;
  readonly status: NavigationDestinationStatus;
  readonly navigable: boolean;
  readonly badgeCount: number | null;
  readonly badgeMax?: number;
  readonly countNoun?: NavigationCountNoun;
};

export type NavigationSectionModel = {
  readonly id: string;
  readonly label: string;
  readonly collapsible: boolean;
  readonly defaultOpen: boolean;
  readonly entries: readonly NavigationEntryModel[];
  readonly leadingControlIds: readonly string[];
  readonly trailingControlIds: readonly string[];
  readonly sections: readonly NavigationSectionModel[];
};

type NavigationEntryPolicy = {
  readonly offered: boolean;
  readonly navigable: boolean;
};

const NAVIGATION_ENTRY_POLICY: Record<
  NavigationDestinationStatus,
  NavigationEntryPolicy
> = {
  [NavigationDestinationStatus.Ready]: { navigable: true, offered: true },
  [NavigationDestinationStatus.Pending]: { navigable: false, offered: true },
  [NavigationDestinationStatus.CapabilityError]: {
    navigable: false,
    offered: true,
  },
  [NavigationDestinationStatus.Unavailable]: {
    navigable: false,
    offered: false,
  },
  [NavigationDestinationStatus.Forbidden]: { navigable: false, offered: false },
};

export function evaluateNavigationDestinationStatus(
  destination: NavigationDestinationInput,
  viewModel: NavigationViewModel
): NavigationDestinationStatus {
  if (!destination.offeredOnHost) {
    return NavigationDestinationStatus.Unavailable;
  }
  if (viewModel.projectionStatus === NavigationProjectionStatus.Pending) {
    return NavigationDestinationStatus.Pending;
  }
  if (viewModel.projectionStatus !== NavigationProjectionStatus.Ready) {
    return NavigationDestinationStatus.CapabilityError;
  }
  const projection = ownProjection(viewModel, destination.id);
  if (projection === undefined) {
    return NavigationDestinationStatus.CapabilityError;
  }
  if (!KNOWN_DESTINATION_STATUSES.has(projection.status)) {
    return NavigationDestinationStatus.CapabilityError;
  }
  return projection.status;
}

export function resolveNavigationBadgeCount(
  count: NavigationDestinationCount | undefined
): number | null {
  if (count === undefined || count.status !== NavigationCountStatus.Ready) {
    return null;
  }
  if (!isPresentableCount(count.value)) {
    return null;
  }
  return count.value > 0 ? count.value : null;
}

function buildEntries(
  destinations: readonly NavigationDestinationInput[],
  viewModel: NavigationViewModel
): NavigationEntryModel[] {
  const entries: NavigationEntryModel[] = [];
  for (const destination of destinations) {
    const status = evaluateNavigationDestinationStatus(destination, viewModel);
    const policy = NAVIGATION_ENTRY_POLICY[status];
    if (!policy.offered) {
      continue;
    }
    const projection = ownProjection(viewModel, destination.id);
    const navigable = policy.navigable && destination.href !== null;
    entries.push({
      id: destination.id,
      label: destination.label,
      href: navigable ? destination.href : null,
      status,
      navigable,
      badgeCount: navigable
        ? resolveNavigationBadgeCount(projection?.count)
        : null,
      badgeMax: destination.badgeMax,
      countNoun: destination.countNoun,
    });
  }
  return entries;
}

function buildSection(
  input: NavigationSectionInput,
  viewModel: NavigationViewModel
): NavigationSectionModel | null {
  const entries = buildEntries(input.destinations ?? [], viewModel);
  const sections: NavigationSectionModel[] = [];
  for (const nested of input.sections ?? []) {
    const built = buildSection(nested, viewModel);
    if (built !== null) {
      sections.push(built);
    }
  }
  const leadingControlIds = offeredControlIds(
    input.controls,
    NavigationControlPlacement.Leading
  );
  const trailingControlIds = offeredControlIds(
    input.controls,
    NavigationControlPlacement.Trailing
  );
  const isEmpty =
    entries.length === 0 &&
    sections.length === 0 &&
    leadingControlIds.length === 0 &&
    trailingControlIds.length === 0;
  if (isEmpty) {
    return null;
  }
  return {
    id: input.id,
    label: input.label,
    collapsible: input.collapsible,
    defaultOpen: input.defaultOpen,
    entries,
    leadingControlIds,
    trailingControlIds,
    sections,
  };
}

export function buildNavigationSectionModel(
  sections: readonly NavigationSectionInput[],
  viewModel: NavigationViewModel
): readonly NavigationSectionModel[] {
  const models: NavigationSectionModel[] = [];
  for (const section of sections) {
    const built = buildSection(section, viewModel);
    if (built !== null) {
      models.push(built);
    }
  }
  return models;
}

const KNOWN_DESTINATION_STATUSES: ReadonlySet<string> = new Set(
  Object.keys(NAVIGATION_ENTRY_POLICY)
);

function ownProjection(
  viewModel: NavigationViewModel,
  destinationId: string
): NavigationDestinationProjection | undefined {
  if (!Object.hasOwn(viewModel.destinations, destinationId)) {
    return;
  }
  return viewModel.destinations[destinationId];
}

export type NavigationCountNoun =
  | string
  | { readonly one: string; readonly other: string };

export const NavigationControlPlacement = {
  Leading: "leading",
  Trailing: "trailing",
} as const;
export type NavigationControlPlacement =
  (typeof NavigationControlPlacement)[keyof typeof NavigationControlPlacement];

export type NavigationControlInput = {
  readonly id: string;
  readonly offeredOnHost: boolean;
  readonly placement?: NavigationControlPlacement;
};

function offeredControlIds(
  controls: readonly NavigationControlInput[] | undefined,
  placement: NavigationControlPlacement
): string[] {
  const ids: string[] = [];
  for (const control of controls ?? []) {
    const controlPlacement =
      control.placement ?? NavigationControlPlacement.Trailing;
    if (control.offeredOnHost && controlPlacement === placement) {
      ids.push(control.id);
    }
  }
  return ids;
}

export function navigationCountNounFor(
  count: number,
  countNoun: NavigationCountNoun
): string {
  if (typeof countNoun === "string") {
    return countNoun;
  }
  return count === 1 ? countNoun.one : countNoun.other;
}
