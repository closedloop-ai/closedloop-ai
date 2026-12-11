"use client";

import { Button } from "@repo/design-system/components/ui/button";
import { FilterChip } from "@repo/design-system/components/ui/filter-chip";
import type { FilterMenuGroup } from "@repo/design-system/components/ui/filter-popover";
import { FilterPopover } from "@repo/design-system/components/ui/filter-popover";
import { cn } from "@repo/design-system/lib/utils";
import {
  buildFacetOnlyFiltersViewModel,
  NOOP_TABLE_FILTERS_CONTROLLER,
} from "../../../shared/lib/facet-filter";

export type MyArtifactsFacet = {
  id: string;
  label: string;
  options: readonly { value: string; label: string }[];
  selectedValues: readonly string[];
  onToggle: (value: string) => void;
};

export function MyArtifactsToolbar({
  facets,
  clearAllLabel,
  onClearAll,
  className,
}: {
  facets: readonly MyArtifactsFacet[];
  clearAllLabel: string;
  onClearAll: () => void;
  className?: string;
}) {
  const groups: FilterMenuGroup[] = facets.map((facet) => ({
    id: facet.id,
    label: facet.label,
    options: facet.options.map((option) => ({
      id: option.value,
      label: option.label,
    })),
    selectedValues: [...facet.selectedValues],
    onToggle: facet.onToggle,
  }));
  const chips = facets.flatMap((facet) =>
    facet.selectedValues.map((value) => ({
      key: `${facet.id}:${value}`,
      label:
        facet.options.find((option) => option.value === value)?.label ?? value,
      remove: () => facet.onToggle(value),
    }))
  );
  return (
    <div
      className={cn("flex flex-wrap items-center justify-end gap-2", className)}
    >
      {chips.map((chip) => (
        <FilterChip key={chip.key} label={chip.label} onRemove={chip.remove} />
      ))}
      {chips.length > 0 ? (
        <Button onClick={onClearAll} size="sm" variant="ghost">
          {clearAllLabel}
        </Button>
      ) : null}
      <FilterPopover
        controller={NOOP_TABLE_FILTERS_CONTROLLER}
        viewModel={buildFacetOnlyFiltersViewModel(groups)}
      />
    </div>
  );
}
