import { OptionsFilterContent } from "@repo/design-system/components/ui/filter-popover";
import { RangeFilterContent } from "@repo/design-system/components/ui/filter-range-submenu";
import type { TableFiltersViewModel } from "@repo/design-system/components/ui/table-filters";

type SessionsFacetGroup = NonNullable<
  TableFiltersViewModel["facetGroups"]
>[number];

export function renderSessionsHeaderFilterContent(
  filterViewModel: TableFiltersViewModel,
  columnId: string
) {
  const group = filterViewModel.facetGroups?.find(
    (candidate) => candidate.id === columnId
  );
  if (!group) {
    return null;
  }
  return <SessionsHeaderFilterGroupContent group={group} />;
}

function SessionsHeaderFilterGroupContent({
  group,
}: {
  group: SessionsFacetGroup;
}) {
  if (group.kind === "range") {
    return <RangeFilterContent clearLabel="Clear" group={group} />;
  }
  return (
    <OptionsFilterContent
      emptyLabel={group.emptyLabel}
      onToggle={group.onToggle}
      options={group.options}
      searchPlaceholder={`Filter ${group.label.toLowerCase()}...`}
      selectedValues={group.selectedValues}
    />
  );
}
