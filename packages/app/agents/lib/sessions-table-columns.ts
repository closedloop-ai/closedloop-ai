import type { GridTableColumn } from "@repo/design-system/components/ui/grid-table";
import { CARD_FALLBACK_BREAKPOINT } from "@repo/design-system/lib/column-order";
import { PRIORITY_COLUMN_LABEL } from "../../shared/lib/priority-constants";
import { PRODUCT_GRID_FAVORITE_COLUMN_LABEL } from "../../shared/lib/product-grid-favorites";
import {
  DS_CHIP_FIT_GEOMETRY,
  estimateChipPlusOverflowWidthPx,
} from "./session-qualifier-fit";

const COST_COLUMN_ID = "cost";

export const SESSIONS_AUTONOMY_COLUMN_ID = "autonomy";

export const SESSIONS_COST_COLUMN_ID = COST_COLUMN_ID;

export const SESSIONS_EXTRA_COLUMN_ID = "extra";

export const SESSIONS_COMMENTS_COLUMN_ID = "comments";

export const SESSIONS_UPDATED_COLUMN_ID = "updated";

export const SESSIONS_BRANCHES_COLUMN_ID = "branches";

export const SESSIONS_TAGS_COLUMN_ID = "tags";

export const SESSIONS_LEGACY_BRANCHES_COLUMN_ID = "branch";

export const SESSIONS_RENAMED_COLUMN_IDS: Readonly<Record<string, string>> = {
  [SESSIONS_LEGACY_BRANCHES_COLUMN_ID]: SESSIONS_BRANCHES_COLUMN_ID,
};

export function normalizeSessionColumnId(columnId: string): string {
  return SESSIONS_RENAMED_COLUMN_IDS[columnId] ?? columnId;
}

export const SESSIONS_COST_COLUMN_WIDTH_PX = 124;

export const SESSIONS_LEAD_COLUMN_MIN_WIDTH_PX = 300;

export const SESSIONS_LEAD_GRID_TRACK = `minmax(${SESSIONS_LEAD_COLUMN_MIN_WIDTH_PX}px, 1fr)`;

export const SESSIONS_EXTRA_COLUMN_GRID_TRACK = "minmax(140px, 0.5fr)";

export const SESSIONS_LEGIBLE_COLUMN_BUDGET_PX = CARD_FALLBACK_BREAKPOINT;

export const SESSIONS_STATUS_COLUMN_ID = "status";

export const SESSIONS_HARNESS_COLUMN_ID = "harness";

export const SESSIONS_OWNER_COLUMN_ID = "owner";
export const SESSIONS_MODEL_COLUMN_ID = "model";

export const SESSIONS_REPO_COLUMN_ID = "repo";
export const SESSIONS_PR_COLUMN_ID = "pr";
export const SESSIONS_MERGE_COLUMN_ID = "merge";

export const SESSIONS_PRIORITY_COLUMN_ID = "priority";

export const SESSIONS_OWNER_COLUMN_WIDTH_PX = 180;

export const SESSIONS_PROJECTS_COLUMN_ID = "projects";

export const SESSIONS_PROJECTS_COLUMN_LABEL = "Owning project";

export const SESSIONS_ISSUES_COLUMN_ID = "issues";

export const SESSIONS_ISSUES_COLUMN_LABEL = "Linked issues";

const GRID_CELL_PADDING_PX = 24;

const SESSIONS_LINKED_ENTITY_REFERENCE_LABEL = "FEA-4209";

const SESSIONS_LINKED_ENTITY_CONTENT_WIDTH_PX = Math.ceil(
  estimateChipPlusOverflowWidthPx(
    SESSIONS_LINKED_ENTITY_REFERENCE_LABEL,
    DS_CHIP_FIT_GEOMETRY
  )
);

export const SESSIONS_LINKED_ENTITY_COLUMN_MIN_WIDTH_PX =
  SESSIONS_LINKED_ENTITY_CONTENT_WIDTH_PX + GRID_CELL_PADDING_PX;

export const SESSIONS_LINKED_ENTITY_COLUMN_GRID_TRACK = `minmax(${SESSIONS_LINKED_ENTITY_COLUMN_MIN_WIDTH_PX}px, 0.5fr)`;

export type SessionsColumnSpec = GridTableColumn & {
  width: string;

  minWidthPx?: number;
};

export const SESSIONS_COLUMN_SPECS = [
  {
    id: SESSIONS_STATUS_COLUMN_ID,
    label: "Status",
    width: "132px",
    sortable: true,
  },

  {
    id: SESSIONS_PRIORITY_COLUMN_ID,
    label: PRIORITY_COLUMN_LABEL,
    width: "120px",
    sortable: true,
  },

  {
    id: SESSIONS_TAGS_COLUMN_ID,
    label: "Tags",
    width: SESSIONS_LINKED_ENTITY_COLUMN_GRID_TRACK,
    minWidthPx: SESSIONS_LINKED_ENTITY_COLUMN_MIN_WIDTH_PX,
  },

  {
    id: SESSIONS_OWNER_COLUMN_ID,
    label: "Owner",
    width: `${SESSIONS_OWNER_COLUMN_WIDTH_PX}px`,
    sortable: true,
  },
  {
    id: SESSIONS_AUTONOMY_COLUMN_ID,
    label: "Autonomy",
    width: "140px",
    sortable: true,
  },

  {
    id: SESSIONS_PROJECTS_COLUMN_ID,
    label: SESSIONS_PROJECTS_COLUMN_LABEL,
    width: SESSIONS_LINKED_ENTITY_COLUMN_GRID_TRACK,
    minWidthPx: SESSIONS_LINKED_ENTITY_COLUMN_MIN_WIDTH_PX,
  },
  {
    id: SESSIONS_REPO_COLUMN_ID,
    label: "Repository",
    width: "180px",
    sortable: true,
  },

  {
    id: SESSIONS_BRANCHES_COLUMN_ID,
    label: "Linked branches",
    width: "180px",
  },

  {
    id: SESSIONS_ISSUES_COLUMN_ID,
    label: SESSIONS_ISSUES_COLUMN_LABEL,
    width: SESSIONS_LINKED_ENTITY_COLUMN_GRID_TRACK,
    minWidthPx: SESSIONS_LINKED_ENTITY_COLUMN_MIN_WIDTH_PX,
  },
  {
    id: SESSIONS_HARNESS_COLUMN_ID,
    label: "Harness",
    width: "124px",
    sortable: true,
  },
  {
    id: SESSIONS_MODEL_COLUMN_ID,
    label: "Model",
    width: "160px",
    sortable: true,
  },
  {
    id: "duration",
    label: "Duration",
    width: "104px",
    sortable: true,
  },

  {
    id: COST_COLUMN_ID,
    label: "Cost",
    width: `${SESSIONS_COST_COLUMN_WIDTH_PX}px`,
    sortable: true,
    className: "justify-end",
  },

  {
    id: "started",
    label: "Started",
    width: "120px",
    sortable: true,
  },

  {
    id: SESSIONS_UPDATED_COLUMN_ID,
    label: "Updated",
    width: "120px",
    sortable: true,
  },
  {
    id: "lastActivity",
    label: "Last active",
    width: "120px",
    sortable: true,
  },

  {
    id: SESSIONS_PR_COLUMN_ID,
    label: "PR",
    width: "148px",
  },
  {
    id: SESSIONS_MERGE_COLUMN_ID,
    label: "Merge",
    width: "116px",
  },
  {
    id: SESSIONS_COMMENTS_COLUMN_ID,
    label: "Comments",
    width: "120px",
    sortable: false,
  },
] as const satisfies readonly SessionsColumnSpec[];

export const SESSIONS_DEFAULT_HIDDEN_COLUMN_IDS: readonly string[] = [
  SESSIONS_COMMENTS_COLUMN_ID,
  SESSIONS_PR_COLUMN_ID,
  SESSIONS_MERGE_COLUMN_ID,
  "started",

  SESSIONS_UPDATED_COLUMN_ID,

  SESSIONS_PROJECTS_COLUMN_ID,
  SESSIONS_ISSUES_COLUMN_ID,

  SESSIONS_TAGS_COLUMN_ID,
];

export const SESSIONS_DATA_COLUMN_ORDER: readonly string[] =
  SESSIONS_COLUMN_SPECS.map((spec) => spec.id);

export const SESSIONS_COLUMN_WIDTH_PX: Readonly<Record<string, number>> =
  Object.fromEntries(
    SESSIONS_COLUMN_SPECS.map((spec) => [
      spec.id,

      "minWidthPx" in spec
        ? spec.minWidthPx
        : Number.parseFloat(spec.width) || 0,
    ])
  );

export type SessionsColumnId = (typeof SESSIONS_COLUMN_SPECS)[number]["id"];

export const SESSIONS_LEGACY_UNSORTABLE_COLUMN_IDS: ReadonlySet<string> =
  new Set<SessionsColumnId>([SESSIONS_AUTONOMY_COLUMN_ID]);

export const SESSIONS_FAVORITE_COLUMN_LABEL =
  PRODUCT_GRID_FAVORITE_COLUMN_LABEL;
