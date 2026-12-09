import type {
  FilterFacetGroup,
  FilterMenuGroup,
} from "@repo/design-system/components/ui/table-filters";

export type SessionFilterChip = {
  key: string;
  facetLabel: string;
  valueLabel: string;
  remove: () => void;
};

export function deriveSessionFilterChips(
  groups: readonly FilterFacetGroup[]
): SessionFilterChip[] {
  const chips: SessionFilterChip[] = [];
  for (const group of groups) {
    const optionLabelByValue = new Map(
      group.options.map((option) => [option.id, option.label])
    );
    for (const value of group.selectedValues) {
      chips.push({
        key: `${group.id}:${value}`,
        facetLabel: group.label,
        valueLabel: optionLabelByValue.get(value) ?? value,
        remove: () => group.onToggle(value),
      });
    }
  }
  return chips;
}

const OWNER_FACET_GROUP_ID = "owner";

export type SessionOwnerNameResolver = (userId: string) => string | undefined;

export function resolveOwnerChipLabel(
  userId: string,
  inWindowLabel: string | undefined,
  resolveOrgMemberName?: SessionOwnerNameResolver
): string {
  return inWindowLabel ?? resolveOrgMemberName?.(userId) ?? userId;
}

export function buildSessionOwnerScopeChip(
  groups: readonly FilterFacetGroup[],
  userId: string,
  onRemove: () => void,
  resolveOrgMemberName?: SessionOwnerNameResolver
): SessionFilterChip {
  const ownerGroup = groups.find((group) => group.id === OWNER_FACET_GROUP_ID);
  const optionLabel = ownerGroup?.options.find(
    (option) => option.id === userId
  )?.label;
  return {
    key: `${OWNER_FACET_GROUP_ID}:${userId}`,
    facetLabel: ownerGroup?.label ?? "Owner",
    valueLabel: resolveOwnerChipLabel(
      userId,
      optionLabel,
      resolveOrgMemberName
    ),
    remove: onRemove,
  };
}

export function mergeSessionScopeChips(
  scopeChips: readonly SessionFilterChip[],
  facetChips: readonly SessionFilterChip[]
): SessionFilterChip[] {
  const scopeKeys = new Set(scopeChips.map((chip) => chip.key));
  const merged: SessionFilterChip[] = [...scopeChips];
  for (const chip of facetChips) {
    if (!scopeKeys.has(chip.key)) {
      merged.push(chip);
    }
  }
  return merged;
}

export function foldOwnerScopeIntoFacetGroups(
  groups: readonly FilterMenuGroup[],
  scopeUserId: string,
  onRemoveScope: () => void,
  resolveOrgMemberName?: SessionOwnerNameResolver
): FilterMenuGroup[] {
  return groups.map((group) => {
    if (group.id !== OWNER_FACET_GROUP_ID || group.kind === "range") {
      return group;
    }
    const existingOption = group.options.find(
      (option) => option.id === scopeUserId
    );
    return {
      ...group,
      options: [
        existingOption ?? {
          id: scopeUserId,
          label: resolveOwnerChipLabel(
            scopeUserId,
            undefined,
            resolveOrgMemberName
          ),
        },
        ...group.options.filter((option) => option.id !== scopeUserId),
      ],
      selectedValues: [
        scopeUserId,
        ...group.selectedValues.filter((value) => value !== scopeUserId),
      ],
      onToggle: (value: string) =>
        value === scopeUserId ? onRemoveScope() : group.onToggle(value),
    };
  });
}

const SEARCH_FACET_GROUP_ID = "search";

const SEARCH_FACET_LABEL = "Search";

export function foldSessionSearchIntoFacetGroups(
  groups: readonly FilterMenuGroup[],
  search: string,
  onClearSearch: () => void
): FilterMenuGroup[] {
  if (search === "") {
    return [...groups];
  }
  return [
    {
      id: SEARCH_FACET_GROUP_ID,
      label: SEARCH_FACET_LABEL,
      options: [{ id: search, label: search }],
      selectedValues: [search],
      onToggle: () => onClearSearch(),
    },
    ...groups,
  ];
}

export type SessionProjectNameResolver = (
  projectId: string
) => string | undefined;

export function resolveProjectChipLabel(
  projectId: string,
  inWindowLabel: string | undefined,
  resolveOrgProjectName?: SessionProjectNameResolver
): string {
  return inWindowLabel ?? resolveOrgProjectName?.(projectId) ?? projectId;
}
