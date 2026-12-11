"use client";

import type { TableFiltersReturn } from "@repo/app/documents/hooks/use-table-filters";
import type { FilterCurrentUser } from "@repo/app/shared/hooks/use-filter-current-user";
import { ActiveFiltersBar as DesignSystemActiveFiltersBar } from "@repo/design-system/components/ui/active-filters-bar";
import type { User } from "@repo/design-system/components/ui/user-select-popover";
import type { ReactNode } from "react";
import { useDocumentTableFilterUi } from "./use-document-table-filter-ui";

type ActiveFiltersBarProps = {
  currentUser?: FilterCurrentUser | null;
  filtersReturn: TableFiltersReturn;
  teamMembers: User[];
  teamMembersLoading: boolean;
  teamMembersError: string | null;
  hideAssignee?: boolean;
  extraChips?: ReactNode;
  showFilterControls?: boolean;
};

export function ActiveFiltersBar({
  extraChips,
  showFilterControls,
  ...props
}: ActiveFiltersBarProps) {
  const { controller, viewModel } = useDocumentTableFilterUi(props);

  return (
    <DesignSystemActiveFiltersBar
      controller={controller}
      extraChips={extraChips}
      showFilterControls={showFilterControls}
      viewModel={viewModel}
    />
  );
}
