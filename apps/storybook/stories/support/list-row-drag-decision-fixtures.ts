import { BranchListSortKey } from "@repo/api/src/types/branch-list-contract";
import { Priority } from "@repo/api/src/types/common";
import { DocumentStatus } from "@repo/api/src/types/document";
import { ProjectStatus } from "@repo/api/src/types/project";
import {
  HierarchyAvailability,
  type ProjectTreeDetailsResponse,
} from "@repo/api/src/types/project-tree";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { createSessionTableRowFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import {
  AgentSessionCapability,
  type AgentSessionsDataSource,
} from "@repo/app/agents/data-source/agent-sessions-data-source";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import {
  SESSIONS_PRIORITY_COLUMN_ID,
  SESSIONS_STATUS_COLUMN_ID,
} from "@repo/app/agents/lib/sessions-table-columns";
import {
  BRANCH_PRIORITY_COLUMN_ID,
  BRANCH_SORT_KEY_COLUMN_IDS,
} from "@repo/app/branches/lib/branch-column-view-model";
import type { BranchRow } from "@repo/app/branches/lib/branch-row";
import { BRANCH_SAMPLE_ROWS } from "@repo/app/branches/lib/branch-sample-data";
import { makeProjectSummaryRow } from "@repo/app/projects/__tests__/project-summary-row-fixtures";
import { ProjectArtifactList } from "@repo/app/projects/components/project-artifact-list";
import {
  PROJECT_STORY_TEAM_ID,
  projectStoryArtifact,
  projectStoryChild,
  projectStoryProject,
  projectStoryReadRoutes,
  useProjectStoryRoute,
} from "@repo/app/projects/components/project-artifact-story-fixtures";
import { ProjectList } from "@repo/app/projects/components/project-list";
import { projectRowMenuContent } from "@repo/app/projects/components/project-row-actions";
import type { ProjectViewState } from "@repo/app/projects/lib/project-saved-views";
import {
  PROJECT_SUMMARY_COLUMN_IDS,
  PROJECT_SUMMARY_LEADING_COLUMN_WIDTH_PX,
} from "@repo/app/projects/lib/project-summary-columns";
import type { ProjectSummaryRow } from "@repo/app/projects/lib/project-summary-row";
import { INITIAL_PROJECT_FILTERS } from "@repo/app/projects/lib/project-summary-view";
import {
  projectsRememberedView,
  projectsRememberedViewHost,
} from "@repo/app/projects/lib/projects-remembered-view";
import { useTableViewStorageKey } from "@repo/app/shared/hooks/use-table-view-storage-key";
import { ownRecordKey } from "@repo/app/shared/remembered-view/remembered-view-record-key";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import {
  EMPTY_TABLE_GROUPING,
  type TableGroupingState,
} from "@repo/design-system/components/ui/table-toolbar-model";
import { createElement, useRef, useState } from "react";
import { fn, userEvent, within } from "storybook/test";
import {
  ARTIFACT_SORT_BY_UPDATED,
  placementWrites,
} from "./list-row-drag-artifact-fixtures";
import { storyGridRowById } from "./list-row-drag-story-fixtures";

const BRANCH_REPOSITORY_FIELD =
  BRANCH_SORT_KEY_COLUMN_IDS[BranchListSortKey.Repo];

function groupingBy(
  primary: string | null,
  secondary: string | null = null
): TableGroupingState {
  return {
    primary: { ...EMPTY_TABLE_GROUPING.primary, fieldId: primary },
    secondary: { ...EMPTY_TABLE_GROUPING.secondary, fieldId: secondary },
  };
}

export const UNGROUPED = groupingBy(null);
export const SESSIONS_BY_PRIORITY = groupingBy(SESSIONS_PRIORITY_COLUMN_ID);
export const SESSIONS_BY_STATUS = groupingBy(SESSIONS_STATUS_COLUMN_ID);
export const SESSIONS_BY_STATUS_THEN_PRIORITY = groupingBy(
  SESSIONS_STATUS_COLUMN_ID,
  SESSIONS_PRIORITY_COLUMN_ID
);
export const BRANCHES_BY_PRIORITY = groupingBy(BRANCH_PRIORITY_COLUMN_ID);
export const BRANCHES_BY_REPOSITORY = groupingBy(BRANCH_REPOSITORY_FIELD);
export const BRANCHES_BY_REPOSITORY_THEN_PRIORITY = groupingBy(
  BRANCH_REPOSITORY_FIELD,
  BRANCH_PRIORITY_COLUMN_ID
);

export const WRITABLE_SESSION = createSessionTableRowFixture({
  id: "decision-session-writable",
  name: "session/decision-writable",
  priority: Priority.Low,
});
export const UNKNOWN_PRIORITY_SESSION = withoutPriority(
  createSessionTableRowFixture({
    id: "decision-session-unknown",
    name: "session/decision-unknown",
  })
);
export const READ_ONLY_SESSION = createSessionTableRowFixture({
  id: "decision-session-read-only",
  name: "session/decision-read-only",
  priority: Priority.Low,
});
export const HANDLE_RULE_SESSION_ROWS: readonly SessionTableRow[] = [
  WRITABLE_SESSION,
  UNKNOWN_PRIORITY_SESSION,
  READ_ONLY_SESSION,
];

function withReadOnlyPriority(
  source: AgentSessionsDataSource,
  readOnlyIds: ReadonlySet<string>
): AgentSessionsDataSource {
  const capabilitiesOf = source.capabilitiesForSession?.bind(source);
  if (!capabilitiesOf) {
    throw new Error("the Sessions source projects no per-row capabilities");
  }
  return {
    ...source,
    capabilitiesForSession: (id) =>
      readOnlyIds.has(id)
        ? {
            ...capabilitiesOf(id),
            [AgentSessionCapability.UpdatePriority]: false,
          }
        : capabilitiesOf(id),
  };
}

export function readOnlySessionSource(
  source: AgentSessionsDataSource
): AgentSessionsDataSource {
  return withReadOnlyPriority(source, new Set([READ_ONLY_SESSION.id]));
}

export function withoutPriorityWrite(
  source: AgentSessionsDataSource
): AgentSessionsDataSource {
  return { ...source, updatePriority: undefined };
}

export const KNOWN_PRIORITY_BRANCH: BranchRow = {
  ...sampleBranch(0),
  artifactId: "decision-branch-artifact-known",
  id: "decision-branch-known",
  priority: Priority.Low,
};
export const UNKNOWN_PRIORITY_BRANCH: BranchRow = withoutPriority({
  ...sampleBranch(1),
  artifactId: "decision-branch-artifact-unknown",
  id: "decision-branch-unknown",
});

export const OWN_BAND_LOW_SESSION = createSessionTableRowFixture({
  id: "decision-session-own-low",
  name: "session/decision-own-low",
  priority: Priority.Low,
  status: SESSION_STATUS.ACTIVE,
});
export const OWN_BAND_URGENT_SESSION = createSessionTableRowFixture({
  id: "decision-session-own-urgent",
  name: "session/decision-own-urgent",
  priority: Priority.Urgent,
  status: SESSION_STATUS.ACTIVE,
});
export const OTHER_BAND_URGENT_SESSION = createSessionTableRowFixture({
  id: "decision-session-other-urgent",
  name: "session/decision-other-urgent",
  priority: Priority.Urgent,
  status: SESSION_STATUS.INACTIVE,
});

export const OWN_BAND_LOW_BRANCH: BranchRow = {
  ...sampleBranch(0),
  artifactId: "decision-branch-artifact-own-low",
  id: "decision-branch-own-low",
  priority: Priority.Low,
  repo: "decision-repository-own",
};
export const OWN_BAND_URGENT_BRANCH: BranchRow = {
  ...sampleBranch(1),
  artifactId: "decision-branch-artifact-own-urgent",
  id: "decision-branch-own-urgent",
  priority: Priority.Urgent,
  repo: "decision-repository-own",
};
export const OTHER_BAND_URGENT_BRANCH: BranchRow = {
  ...sampleBranch(2),
  artifactId: "decision-branch-artifact-other-urgent",
  id: "decision-branch-other-urgent",
  priority: Priority.Urgent,
  repo: "decision-repository-other",
};

export const SESSIONS_STORY_FAVORITES = {
  favoriteIds: new Set<string>(),
  onBulkChange: fn(),
  onChange: fn(),
};

const PRIORITY_WRITE_KEYS = new Set([
  "expectedPriority",
  "priority",
  "surface",
]);

export const SORTED_PROJECT_HIGH = makeProjectSummaryRow({
  id: "decision-project-high",
  name: "Decision project high",
  priority: Priority.High,
});
export const SORTED_PROJECT_LOW = makeProjectSummaryRow({
  id: "decision-project-low",
  name: "Decision project low",
  priority: Priority.Low,
});

export const projectGroupChanges = fn();

const SORTED_PROJECT_VIEW_NAME = "Decision sorted by name";

export type ProjectListCaseInputs = {
  groupBy: "none" | "priority" | "status";

  persists: boolean;

  rowActions?: boolean;
  sorted: boolean;

  viewKey: string;
};

export function ProjectListCase({
  groupBy,
  persists,
  rowActions = false,
  rows = [SORTED_PROJECT_HIGH, SORTED_PROJECT_LOW],
  selectedIds,
  sorted,
  viewKey,
}: ProjectListCaseInputs & {
  rows?: readonly ProjectSummaryRow[];

  selectedIds?: readonly string[];
}) {
  const [selection, setSelection] = useState<ReadonlySet<string>>(
    () => new Set(selectedIds ?? [])
  );
  const rememberedView = projectsRememberedViewHost(viewKey, false);

  const { storageKey } = useTableViewStorageKey({
    keyPrefix: projectsRememberedView(rememberedView.route).keyPrefix,
    persistKey: rememberedView.key,
  });
  const seededKey = useRef<string | null>(null);
  if (storageKey && seededKey.current !== storageKey) {
    seededKey.current = storageKey;
    const view: ProjectViewState = {
      columnOrder: [...PROJECT_SUMMARY_COLUMN_IDS],
      columnWidths: {},
      filters: INITIAL_PROJECT_FILTERS,
      groupBy,
      groupOrder: "custom",
      layout: "list",
      leadingColumnWidth: PROJECT_SUMMARY_LEADING_COLUMN_WIDTH_PX,
      secondaryGroupBy: "none",
      secondaryGroupOrder: "asc",
      showEmptyGroups: false,
      showEmptySubgroups: false,
      sortActive: sorted,
      sortBy: "name",
      sortDir: "asc",
      visibleColumnIds: [...PROJECT_SUMMARY_COLUMN_IDS],
    };
    globalThis.localStorage?.setItem(
      ownRecordKey(storageKey),
      JSON.stringify({
        savedViews: {
          activeViewId: null,
          views: [
            {
              arrangement: view,
              id: "decision",
              name: SORTED_PROJECT_VIEW_NAME,
            },
          ],
        },
      })
    );
  }
  return createElement(ProjectList, {
    onProjectGroupChange: persists ? projectGroupChanges : undefined,

    rememberedView,
    // ISS-14491: the list's rows open the project menu on a right-click.
    renderRowContextMenu: rowActions
      ? (row: ProjectSummaryRow) =>
          projectRowMenuContent({
            links: {},
            onDelete: fn(),
            onUpdateStatus: fn(),
            projectId: row.id,
            status: row.status ?? ProjectStatus.InProgress,
          })
      : undefined,
    rows,
    ...(selectedIds
      ? {
          bulkSelection: {
            actions: [],
            enabled: true,
            onChange: setSelection,
            selectedIds: selection,
          },
        }
      : {}),
  });
}

export const MIXED_PROJECT_ROWS = [
  makeProjectSummaryRow({
    id: "mixed-project-started-a",
    name: "Mixed project started A",
    status: ProjectStatus.InProgress,
  }),
  makeProjectSummaryRow({
    id: "mixed-project-statusless",
    name: "Mixed project statusless",
    status: undefined,
  }),
  makeProjectSummaryRow({
    id: "mixed-project-started-b",
    name: "Mixed project started B",
    status: ProjectStatus.InProgress,
  }),
  makeProjectSummaryRow({
    id: "mixed-project-completed",
    name: "Mixed project completed",
    status: ProjectStatus.Completed,
  }),
];

export function MixedSelectionProjectList() {
  return createElement(ProjectListCase, {
    groupBy: "status",
    persists: true,
    rows: MIXED_PROJECT_ROWS,
    selectedIds: MIXED_PROJECT_ROWS.slice(0, 3).map((row) => row.id),
    sorted: false,
    viewKey: "list-row-drag-decisions-mixed-projects",
  });
}

export function SortedProjectList() {
  return createElement(ProjectListCase, {
    groupBy: "priority",
    persists: true,
    sorted: true,
    viewKey: "list-row-drag-decisions-projects",
  });
}

const PROJECT_VIEWS_TRIGGER = /^Views$/;

export async function applyProjectListView(
  canvasElement: HTMLElement
): Promise<void> {
  const [views] = within(canvasElement).getAllByRole("button", {
    name: PROJECT_VIEWS_TRIGGER,
  });
  if (!views) {
    throw new Error("the Project List shows no Views trigger");
  }
  await userEvent.click(views);
  await userEvent.click(
    await within(canvasElement.ownerDocument.body).findByRole(
      "menuitem",
      { name: SORTED_PROJECT_VIEW_NAME },

      { timeout: 10_000 }
    )
  );
}

const PROJECT_DETAIL_TREE: ProjectTreeDetailsResponse = {
  externalParents: [],
  nodes: [
    { children: [], root: projectStoryArtifact },
    {
      children: [],
      root: {
        ...projectStoryArtifact,
        id: "88888888-8888-4888-8888-888888888888",
        name: "Decision in review",
        slug: "PRD-88",
        status: DocumentStatus.InReview,
      },
    },
  ],
  projectVersion: "revision-1",
};

export const PROJECT_DETAIL_STATUS_LOCKED_TREE: ProjectTreeDetailsResponse = {
  ...PROJECT_DETAIL_TREE,
  nodes: PROJECT_DETAIL_TREE.nodes.map((node, index) =>
    index === 1
      ? { ...node, root: { ...node.root, status: "NOT_A_STATUS" } }
      : node
  ),
};

export const PROJECT_DETAIL_MIXED_TREE: ProjectTreeDetailsResponse = {
  externalParents: [],
  nodes: [
    {
      children: [],
      root: {
        ...projectStoryArtifact,
        id: "88888888-8888-4888-8888-888888888888",
        name: "Decision loose root",
        slug: "PRD-88",
      },
    },
    { children: [projectStoryChild], root: projectStoryArtifact },
  ],
  projectVersion: "revision-1",
};

export const PROJECT_DETAIL_PARTIAL_CHILDREN_TREE: ProjectTreeDetailsResponse =
  {
    ...PROJECT_DETAIL_TREE,
    nodes: PROJECT_DETAIL_TREE.nodes.map((node, index) =>
      index === 1
        ? {
            ...node,
            hierarchy: {
              availability: HierarchyAvailability.Partial,
              childCount: 2,
              nextCursor: "children-page-2",
            },
          }
        : node
    ),
  };

export const PROJECT_DETAIL_HELD_CHILD_PAGE_ROUTE: FixtureRoute = {
  method: "GET",
  path: `/projects/${projectStoryProject.id}/tree`,
  respond: () => new Promise<never>(() => undefined),
};

export const PROJECT_DETAIL_ROWS = PROJECT_DETAIL_TREE.nodes.map((node) => ({
  id: node.root.id,
  label: node.root.slug ?? node.root.name,
}));

export const PROJECT_DETAIL_ROW_IDS = PROJECT_DETAIL_ROWS.map((row) => row.id);

export const PROJECT_DETAIL_PLACEMENT_WRITE_ROUTE: FixtureRoute = {
  method: "POST",
  path: `/projects/${projectStoryProject.id}/artifacts/placement`,
  respond: ({ body }) => {
    placementWrites(body);
    return {};
  },
};

export const projectDetailPermissionReads = fn<() => void>();

export function projectDetailRoutes(
  canPlaceArtifacts: boolean | (() => Promise<boolean>)
): FixtureRoute[] {
  return [
    {
      method: "GET",
      path: `/projects/${projectStoryProject.id}/artifacts/placement`,
      respond: async () => {
        projectDetailPermissionReads();
        return {
          canPlaceArtifacts:
            typeof canPlaceArtifacts === "boolean"
              ? canPlaceArtifacts
              : await canPlaceArtifacts(),
          projectId: projectStoryProject.id,
          projectVersion: PROJECT_DETAIL_TREE.projectVersion,
        };
      },
    },
    ...projectStoryReadRoutes({
      projectId: () => projectStoryProject.id,
      projectVersion: () => PROJECT_DETAIL_TREE.projectVersion,
    }),
  ];
}

export function ProjectDetailList({
  category = "all",
  grouped = true,
  sorted,
  tree = PROJECT_DETAIL_TREE,
}: {
  category?: "all" | "documents";
  grouped?: boolean;
  sorted: boolean;
  tree?: ProjectTreeDetailsResponse;
}) {
  const group = grouped ? "group=status" : "group=none";
  const navigated = useProjectStoryRoute({
    projectId: projectStoryProject.id,
    query: sorted
      ? `${group}&sort=${ARTIFACT_SORT_BY_UPDATED}&direction=desc`
      : group,
    tree,
  });
  if (!navigated) {
    return null;
  }
  return createElement(ProjectArtifactList, {
    category,
    failed: false,
    loading: false,
    onRefresh: () => Promise.resolve(tree),
    onRequestCreate: fn(),
    onRetry: fn(),
    project: projectStoryProject,
    teamId: PROJECT_STORY_TEAM_ID,
    tree,
  });
}

export function bandHeaderOfRow(
  canvasElement: HTMLElement,
  rowId: string
): HTMLElement {
  const band = storyGridRowById(canvasElement, rowId).closest<HTMLElement>(
    '[role="rowgroup"]'
  );
  const header = band?.querySelector<HTMLElement>(
    ":scope > [data-grid-group-header]"
  );
  if (!header) {
    throw new Error(`row ${rowId} is painted in no band`);
  }
  return header;
}

export function nonPriorityWriteKeys(body: unknown): string[] {
  if (typeof body !== "object" || body === null) {
    return ["<not an object>"];
  }
  return Object.keys(body).filter((key) => !PRIORITY_WRITE_KEYS.has(key));
}

function sampleBranch(index: number): BranchRow {
  const row = BRANCH_SAMPLE_ROWS[index];
  if (!row) {
    throw new Error(`branch sample row ${index} is missing`);
  }
  return row;
}

function withoutPriority<T extends { priority?: Priority | null }>(row: T): T {
  const copy = { ...row };
  Reflect.deleteProperty(copy, "priority");
  return copy;
}
