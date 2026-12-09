import type {
  GridTableV2Column,
  GridTableV2Group,
} from "@repo/design-system/components/ui/grid-table-v2";
import type { SortDirection } from "@repo/design-system/components/ui/sortable-column-header";

export type GridStoryRow = {
  cost: string;
  runNumber: string;
  id: string;
  owner: string;
  slug: string;
  status: string;
  title: string;
  type: string;
  updated: string;
  updatedAt: string;
};

export const LEAD_COLUMN_WIDTH_PX = 280;
export const DATA_COLUMN_WIDTH_PX = 180;

export const COLUMNS: readonly GridTableV2Column[] = [
  { id: "type", label: "Type", sortable: true, filterable: true },
  {
    id: "status",
    label: "Status",
    sortable: true,
    filterable: true,
    groupable: true,
  },
  {
    id: "owner",
    label: "Owner",
    sortable: true,
    filterable: true,
    groupable: true,
  },
  { id: "updated", label: "Updated", sortable: true },
];

export const ROWS: readonly GridStoryRow[] = [
  {
    cost: "$412.80",
    id: "artifact-1",
    runNumber: "#1042",
    owner: "Pascoe Birchall",
    slug: "FEA-2481",
    status: "In review",
    title: "Unified artifact experience",
    type: "Feature",
    updated: "Aug 26, 2026",
    updatedAt: "2026-08-26",
  },
  {
    cost: "$97.15",
    id: "artifact-2",
    runNumber: "#87",
    owner: "Ottilie Eastwick",
    slug: "FEA-2477",
    status: "Active",
    title: "Canonical table controls",
    type: "Document",
    updated: "Aug 25, 2026",
    updatedAt: "2026-08-25",
  },
  {
    cost: "$1,204.00",
    id: "artifact-3",
    runNumber: "#5",
    owner: "Sam Chen",
    slug: "ISS-4382",
    status: "Draft",
    title: "Portable Sessions surface",
    type: "Session",
    updated: "Aug 24, 2026",
    updatedAt: "2026-08-24",
  },
  {
    cost: "$36.42",
    id: "artifact-4",
    runNumber: "#310",
    owner: "Dana Wu",
    slug: "ISS-4390",
    status: "Active",
    title: "Grid keyboard parity",
    type: "Feature",
    updated: "Aug 23, 2026",
    updatedAt: "2026-08-23",
  },
];

export const FIXTURE_ORDER = ROWS.map(({ id }) => id);
export const OWNER_ASCENDING_ORDER = [
  "artifact-2",
  "artifact-4",
  "artifact-1",
  "artifact-3",
];

export function sortRows(
  rows: readonly GridStoryRow[],
  sortBy: string | null,
  sortDir: SortDirection
): GridStoryRow[] {
  if (!sortBy) {
    return [...rows];
  }
  const direction = sortDir === "asc" ? 1 : -1;
  return [...rows].sort(
    (left, right) =>
      sortValue(left, sortBy).localeCompare(sortValue(right, sortBy)) *
      direction
  );
}

export function buildGroups(
  rows: readonly GridStoryRow[],
  groupBy: string | null
): GridTableV2Group<GridStoryRow>[] | undefined {
  if (!groupBy) {
    return undefined;
  }
  const keys = [...new Set(rows.map((row) => sortValue(row, groupBy)))];
  return keys.map((key) => ({
    key,
    label: key,
    items: rows.filter((row) => sortValue(row, groupBy) === key),
  }));
}

function sortValue(row: GridStoryRow, columnId: string): string {
  if (columnId === "name") {
    return row.title;
  }
  if (columnId === "updated") {
    return row.updatedAt;
  }
  return String(row[columnId as keyof GridStoryRow] ?? "");
}

export function buildLongRowFixture(count: number): readonly GridStoryRow[] {
  return Array.from({ length: count }, (_, index) => {
    const template = ROWS[index % ROWS.length];
    if (!template) {
      throw new Error("the row fixture is empty, so there is nothing to cycle");
    }
    return {
      ...template,
      id: `artifact-long-${index + 1}`,
      runNumber: `#${index + 1}`,
      title: `${template.title} ${index + 1}`,
    };
  });
}
