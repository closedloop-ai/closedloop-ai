import type { GridTableV2Column } from "@repo/design-system/components/ui/grid-table-v2";
import { resolveColumnLayout } from "@repo/design-system/lib/column-layout";
import {
  APPROVED_BRANCH_LEAD_WIDTH,
  type ApprovedBranchColumnSpec,
  approvedBranchColumnRegistry,
} from "./approved-branches-grid-adapter";

/**
 * The four facts a `GridTableV2` mount needs about its data columns, plus the
 * round trip that turns a header-emitted visible order back into a persistable
 * one.
 */
export type BranchColumnLayout = {
  columnOrder: string[];
  columns: GridTableV2Column[];
  columnWidths: Record<string, number>;
  gridTemplateColumns: string;
  toPersistedColumnOrder: (visibleOrder: readonly string[]) => string[];
};

/**
 * `columnSpecs` is the set the SURFACE picked, not the module default.
 */
export type BranchColumnLayoutInput = {
  columnSpecs: readonly ApprovedBranchColumnSpec[];
  columnWidths?: Readonly<Record<string, number>>;
  resolvedColumnOrder: readonly string[];
  visibleColumns: Set<string>;
};

/**
 * One declaration set in, one layout out, with the lead identity track handed
 * in as the caller-owned bracket the registry deliberately does not declare.
 */
export function registryBranchColumnLayout({
  columnSpecs,
  columnWidths,
  resolvedColumnOrder,
  visibleColumns,
}: BranchColumnLayoutInput): BranchColumnLayout {
  const registry = approvedBranchColumnRegistry(columnSpecs);
  return resolveColumnLayout(
    registry,
    {
      columnOrder: resolvedColumnOrder,
      columnWidths,

      hiddenColumnIds: registry.definitions
        .filter((definition) => !visibleColumns.has(definition.id))
        .map((definition) => definition.id),
    },
    { leadingTracks: [APPROVED_BRANCH_LEAD_WIDTH] }
  );
}
