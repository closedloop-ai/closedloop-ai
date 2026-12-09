"use client";
import { LIST_LEAD_COLUMN_LABEL } from "@repo/app/shared/components/list-lead-column-label";
import {
  ProductGridTableV2,
  type ProductGridTableV2Props,
} from "@repo/app/shared/components/product-grid-table-v2";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";
import type { GridTableV2Column } from "@repo/design-system/lib/grid-table-v2-types";
import type { ReactNode } from "react";
import { withoutBranchPriorityColumn } from "../lib/branch-column-view-model";
import type { BranchRow } from "../lib/branch-row";
import {
  APPROVED_BRANCH_COLUMN_SPECS,
  APPROVED_BRANCH_LEAD_WIDTH,
  type ApprovedBranchLeadRenderInput,
  approvedBranchRepositoryLabels,
  renderApprovedBranchCell,
  renderApprovedBranchLead,
} from "./approved-branches-grid-adapter";

export function ApprovedBranchesTable({
  items,
  allRows = items,
  visibleColumns,
  getBranchHref,
  renderBranchLink,
  getSessionsHref,
  sortBy,
  sortDir,
  onSort,
  tagsReadOnly = false,
  includePriorityColumn = false,
}: {
  items: BranchRow[];
  allRows?: BranchRow[];
  visibleColumns?: Set<string>;
  getBranchHref?: (item: BranchRow) => string;
  renderBranchLink?: (input: ApprovedBranchLeadRenderInput) => ReactNode;
  getSessionsHref?: (item: BranchRow) => string;
  sortBy?: string | null;
  sortDir?: SortDirection;
  onSort?: (column: string, direction: SortDirection) => void;
  tagsReadOnly?: boolean;
  includePriorityColumn?: boolean;
}) {
  const offeredSpecs = includePriorityColumn
    ? APPROVED_BRANCH_COLUMN_SPECS
    : withoutBranchPriorityColumn(APPROVED_BRANCH_COLUMN_SPECS);
  const specs = visibleColumns
    ? offeredSpecs.filter((spec) => visibleColumns.has(spec.id))
    : offeredSpecs;
  const labels = approvedBranchRepositoryLabels(allRows);
  const gridProps: ProductGridTableV2Props<BranchRow> = {
    columns: specs.map(
      ({ width: _width, ...column }) => column satisfies GridTableV2Column
    ),
    getRowId: (item) => item.id,
    gridTemplateColumns: [
      APPROVED_BRANCH_LEAD_WIDTH,
      ...specs.map((spec) => spec.width),
    ].join(" "),
    items,
    leadingLabel: LIST_LEAD_COLUMN_LABEL,
    leadingSortKey: "name",
    mode: "expanded",
    onSort,
    renderCell: (columnId, item) =>
      renderApprovedBranchCell(
        columnId,
        item,
        labels,
        getSessionsHref,
        tagsReadOnly
      ),
    renderLead: (item) =>
      renderApprovedBranchLead(item, getBranchHref, renderBranchLink),
    sortBy,
    sortDir,
    virtualizeRows: false,
  };
  return <ProductGridTableV2<BranchRow> {...gridProps} pinLeadColumn />;
}
