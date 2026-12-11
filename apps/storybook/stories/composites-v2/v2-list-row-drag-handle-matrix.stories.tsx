import { Priority } from "@repo/api/src/types/common";
import type { AgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { ISSUE_PRIORITY_COLUMN_ID } from "@repo/app/artifacts/components/artifact-list-model";
import { ArtifactKind } from "@repo/app/shared/components/generic-artifact-surface/preview/fixtures";
import { ProductGridTableV2 } from "@repo/app/shared/components/product-grid-table-v2";
import type { TableGroupingState } from "@repo/design-system/components/ui/table-toolbar-model";
import type { Meta, StoryObj } from "@storybook/react";
import {
  type ArtifactListCase,
  ArtifactListCaseView,
  artifactListCase,
  DECISION_PLACEMENT_DENIED_QUERY_DATA,
  DECISION_PLACEMENT_DENIED_ROUTES,
  DECISION_PLACEMENT_QUERY_DATA,
  DECISION_PLACEMENT_ROUTES,
  DOCUMENT_WRITE_ROUTES,
  SORTED_DOCUMENTS_BY_PRIORITY,
  SORTED_DOCUMENTS_BY_UNWRITABLE_PRIORITY,
  SORTED_DOCUMENTS_UNGROUPED,
  SORTED_ISSUES_BY_PRIORITY,
  SORTED_ISSUES_BY_PROJECT,
} from "../support/list-row-drag-artifact-fixtures";
import {
  applyProjectListView,
  BRANCHES_BY_PRIORITY,
  BRANCHES_BY_REPOSITORY,
  HANDLE_RULE_SESSION_ROWS,
  KNOWN_PRIORITY_BRANCH,
  PROJECT_DETAIL_ROWS,
  ProjectListCase,
  type ProjectListCaseInputs,
  READ_ONLY_SESSION,
  readOnlySessionSource,
  SESSIONS_BY_PRIORITY,
  SESSIONS_BY_STATUS,
  SORTED_PROJECT_HIGH,
  SORTED_PROJECT_LOW,
  UNGROUPED,
  UNKNOWN_PRIORITY_BRANCH,
  UNKNOWN_PRIORITY_SESSION,
  WRITABLE_SESSION,
  withoutPriorityWrite,
} from "../support/list-row-drag-decision-fixtures";
import {
  type ArtifactMatrixCell,
  artifactMatrixCell,
  type HandleMatrixCell,
  type HandleMatrixRow,
  HandleMatrixStage,
  HandleState,
  PROJECT_DETAIL_MATRIX_ROUTES,
  ProjectDetailMatrixList,
  ProjectDetailPermission,
  playHandleMatrix,
  playProjectDetailMatrix,
  rowsWithoutDropCells,
  SessionsDecisionList,
} from "../support/list-row-drag-handle-matrix";
import {
  BRANCHES_PRIORITY_DROP_FLAGS,
  BranchesDecisionList,
  HANDLE_MATRIX_SWEEP,
  PRIORITY_WRITE_ROUTES,
} from "../support/list-row-drag-story-fixtures";

const meta = {
  title: "Composites/Shared/Artifact List/List Row Drag Handle Matrix",
  component: ProductGridTableV2,
  tags: ["stable", "autodocs"],
  parameters: { layout: "fullscreen" },
} satisfies Meta;

// No controls: each story steps through a fixed matrix of a page's own list; the play picks the cell.

export default meta;

type Story = StoryObj;

const { Absent, Live } = HandleState;
const { Denied, Granted, LandsDenied, LandsGranted } = ProjectDetailPermission;
const BY_WRITTEN_FIELD = "grouped by a field the page writes (priority)";

type ProjectDetailCell = HandleMatrixCell & {
  category?: "documents";
  permission: ProjectDetailPermission;
  sorted: boolean;
  statusLocked?: boolean;
};

const PROJECT_DETAIL_CELLS: readonly ProjectDetailCell[] = [
  projectDetailCell(Granted, false, false, Live),
  projectDetailCell(Granted, false, true, Live),
  projectDetailCell(Granted, true, false, Live),
  projectDetailCell(Granted, true, true, Live),
  projectDetailCell(Denied, false, false, Absent),
  projectDetailCell(Denied, false, true, Absent),
  projectDetailCell(Denied, true, false, Absent),
  projectDetailCell(Denied, true, true, Absent),
];

const PROJECT_DETAIL_LANDING_CELLS: readonly ProjectDetailCell[] = [
  projectDetailCell(LandsGranted, false, false, Live),
  projectDetailCell(LandsGranted, false, true, Live),
  projectDetailCell(LandsGranted, true, false, Live),
  projectDetailCell(LandsGranted, true, true, Live),
  projectDetailCell(LandsDenied, false, false, Absent),
  projectDetailCell(LandsDenied, false, true, Absent),
  projectDetailCell(LandsDenied, true, false, Absent),
  projectDetailCell(LandsDenied, true, true, Absent),
];

export const ProjectDetails: Story = projectDetailStory(PROJECT_DETAIL_CELLS);

const TYPE_TAB_CASES: ReadonlyArray<
  readonly [grouped: boolean, sorted: boolean, expected: HandleState]
> = [
  [false, false, Absent],
  [false, true, Absent],
  [true, false, Live],
  [true, true, Live],
];

export const ProjectDetailsTypeTab: Story = projectDetailStory(
  TYPE_TAB_CASES.map(([grouped, sorted, expected]) => ({
    ...projectDetailCell(Granted, grouped, sorted, expected),
    category: "documents" as const,
    name: `the PRDs tab, ${grouped ? "grouped by status" : "ungrouped"}, ${sorted ? "sorted" : "no sort"}`,
  }))
);

export const ProjectDetailsStatusLockedRow: Story = projectDetailStory(
  [true, false].map((grouped) => ({
    ...projectDetailCell(Granted, grouped, false, Live),
    name: `a row whose status cannot be edited, ${grouped ? "grouped by status" : "ungrouped"}, no sort`,
    statusLocked: true,
  }))
);

export const ProjectDetailsPermissionLanding: Story = projectDetailStory(
  PROJECT_DETAIL_LANDING_CELLS
);

const DOCUMENT_CELLS: readonly ArtifactMatrixCell[] = [
  artifactMatrixCell("ungrouped", unsorted(SORTED_DOCUMENTS_UNGROUPED), Live),
  artifactMatrixCell("ungrouped", SORTED_DOCUMENTS_UNGROUPED, Live),
  artifactMatrixCell(
    BY_WRITTEN_FIELD,
    unsorted(SORTED_DOCUMENTS_BY_PRIORITY),
    Live
  ),
  artifactMatrixCell(BY_WRITTEN_FIELD, SORTED_DOCUMENTS_BY_PRIORITY, Live),
  artifactMatrixCell(
    "grouped by a field the page cannot write (priority, no edit handler)",
    unsorted(SORTED_DOCUMENTS_BY_UNWRITABLE_PRIORITY),
    Live
  ),
  artifactMatrixCell(
    "grouped by a field the page cannot write (priority, no edit handler)",
    SORTED_DOCUMENTS_BY_UNWRITABLE_PRIORITY,
    Live
  ),
];

const ISSUE_CELLS: readonly ArtifactMatrixCell[] = [
  artifactMatrixCell("ungrouped", issuesUngrouped(false), Live),
  artifactMatrixCell("ungrouped", issuesUngrouped(true), Live),
  artifactMatrixCell(
    BY_WRITTEN_FIELD,
    unsorted(SORTED_ISSUES_BY_PRIORITY),
    Live
  ),
  artifactMatrixCell(BY_WRITTEN_FIELD, SORTED_ISSUES_BY_PRIORITY, Live),
  artifactMatrixCell(
    "grouped by a field the page cannot write (project)",
    unsorted(SORTED_ISSUES_BY_PROJECT),
    Live
  ),
  artifactMatrixCell(
    "grouped by a field the page cannot write (project)",
    SORTED_ISSUES_BY_PROJECT,
    Live
  ),
];

const ARTIFACT_MATRIX_PARAMETERS = {
  ...HANDLE_MATRIX_SWEEP,
  appCore: {
    apiRoutes: [...DOCUMENT_WRITE_ROUTES, ...DECISION_PLACEMENT_ROUTES],
    queryData: DECISION_PLACEMENT_QUERY_DATA,
  },
};

export const Documents: Story = artifactStory(DOCUMENT_CELLS);

export const Issues: Story = artifactStory(ISSUE_CELLS);

const ARTIFACT_MATRIX_NO_PLACEMENT_PARAMETERS = {
  ...HANDLE_MATRIX_SWEEP,
  appCore: {
    apiRoutes: [...DOCUMENT_WRITE_ROUTES, ...DECISION_PLACEMENT_DENIED_ROUTES],
    queryData: DECISION_PLACEMENT_DENIED_QUERY_DATA,
  },
};

export const DocumentsWithoutPlacementPermission: Story = {
  ...artifactStory([
    artifactMatrixCell(
      "ungrouped",
      unsorted(SORTED_DOCUMENTS_UNGROUPED),
      Absent
    ),
  ]),
  parameters: ARTIFACT_MATRIX_NO_PLACEMENT_PARAMETERS,
};

export const IssuesWithoutPlacementPermission: Story = {
  ...artifactStory([
    artifactMatrixCell("ungrouped", issuesUngrouped(false), Absent),
  ]),
  parameters: ARTIFACT_MATRIX_NO_PLACEMENT_PARAMETERS,
};

export const DocumentsRowsWithoutADrop: Story = artifactStory(
  rowsWithoutDropCells(ArtifactKind.Document)
);

export const IssuesRowsWithoutADrop: Story = artifactStory(
  rowsWithoutDropCells(ArtifactKind.Issue)
);

type SessionsCell = HandleMatrixCell & {
  grouping: TableGroupingState;
  source: (own: AgentSessionsDataSource) => AgentSessionsDataSource;
};

const SESSIONS_CELLS: readonly SessionsCell[] = [
  sessionsCell("ungrouped", UNGROUPED, readOnlySessionSource, Absent),
  sessionsCell(
    "grouped by Priority",
    SESSIONS_BY_PRIORITY,
    readOnlySessionSource,
    Live
  ),
  sessionsCell(
    "grouped by Status",
    SESSIONS_BY_STATUS,
    readOnlySessionSource,
    Absent
  ),
  sessionsCell(
    "grouped by Priority, a source with no priority write",
    SESSIONS_BY_PRIORITY,
    withoutPriorityWrite,
    Absent
  ),
];

export const Sessions: Story = {
  parameters: {
    ...HANDLE_MATRIX_SWEEP,
    appCore: { apiRoutes: PRIORITY_WRITE_ROUTES },
  },
  render: () => (
    <HandleMatrixStage
      cells={SESSIONS_CELLS}
      render={(cell) => (
        <SessionsDecisionList
          grouping={cell.grouping}
          rows={HANDLE_RULE_SESSION_ROWS}
          source={cell.source}
        />
      )}
    />
  ),
  play: (context) => playHandleMatrix(context, SESSIONS_CELLS),
};

type BranchesCell = HandleMatrixCell & {
  grouping: TableGroupingState;
  readOnly: boolean;
};

const BRANCHES_CELLS: readonly BranchesCell[] = [
  branchesCell("ungrouped", UNGROUPED, false, Absent),
  branchesCell("grouped by Priority", BRANCHES_BY_PRIORITY, false, Live),
  branchesCell("grouped by Repository", BRANCHES_BY_REPOSITORY, false, Absent),
  branchesCell("ungrouped", UNGROUPED, true, Absent),
  branchesCell("grouped by Priority", BRANCHES_BY_PRIORITY, true, Absent),
  branchesCell("grouped by Repository", BRANCHES_BY_REPOSITORY, true, Absent),
];

export const Branches: Story = {
  parameters: {
    ...HANDLE_MATRIX_SWEEP,
    appCore: {
      apiRoutes: PRIORITY_WRITE_ROUTES,
      enabledFlags: BRANCHES_PRIORITY_DROP_FLAGS,
    },
  },
  render: () => (
    <HandleMatrixStage
      cells={BRANCHES_CELLS}
      render={(cell) => (
        <BranchesDecisionList
          grouping={cell.grouping}
          readOnly={cell.readOnly}
          rows={[KNOWN_PRIORITY_BRANCH, UNKNOWN_PRIORITY_BRANCH]}
        />
      )}
    />
  ),
  play: (context) => playHandleMatrix(context, BRANCHES_CELLS),
};

type ProjectListCell = HandleMatrixCell & { list: ProjectListCaseInputs };

const PROJECT_LIST_CELLS: readonly ProjectListCell[] = [
  projectListCell("none", false, true, Absent),
  projectListCell("none", true, true, Absent),
  projectListCell("priority", false, true, Live),
  projectListCell("priority", true, true, Live),
  projectListCell("none", false, false, Absent),
  projectListCell("none", true, false, Absent),
  projectListCell("priority", false, false, Absent),
  projectListCell("priority", true, false, Absent),
];

export const ProjectList: Story = {
  parameters: HANDLE_MATRIX_SWEEP,
  render: () => (
    <HandleMatrixStage
      cells={PROJECT_LIST_CELLS}
      render={(cell) => <ProjectListCase {...cell.list} />}
    />
  ),
  play: (context) =>
    playHandleMatrix(context, PROJECT_LIST_CELLS, {
      settled: () => applyProjectListView(context.canvasElement),
    }),
};

function projectDetailCell(
  permission: ProjectDetailPermission,
  grouped: boolean,
  sorted: boolean,
  expected: HandleState
): ProjectDetailCell {
  return {
    grouped,
    name: `permission ${permission}, ${grouped ? "grouped by status" : "ungrouped"}, ${sorted ? "sorted" : "no sort"}`,
    permission,
    rows: PROJECT_DETAIL_ROWS.map((row) => ({ ...row, expected })),
    sorted,
  };
}

function unsorted(list: ArtifactListCase): ArtifactListCase {
  const search = new URLSearchParams(list.search);
  search.delete("sort");
  search.delete("direction");
  return {
    ...list,
    key: `${list.key}-unsorted`,
    search: `?${search.toString()}`,
  };
}

function issuesUngrouped(sorted: boolean): ArtifactListCase {
  return artifactListCase({
    editHandlers: SORTED_ISSUES_BY_PRIORITY.editHandlers,
    key: `matrix-issues-ungrouped-${sorted ? "sorted" : "unsorted"}`,
    kind: ArtifactKind.Issue,
    rows: [Priority.Low, Priority.High].map((priority) => ({
      priority,
      projectId: SORTED_ISSUES_BY_PRIORITY.documents[0]?.projectId ?? "",
    })),
    sorted,
  });
}

function sessionsCell(
  grouping: string,
  state: TableGroupingState,
  source: SessionsCell["source"],
  writable: HandleState
): SessionsCell {
  return {
    grouped: state !== UNGROUPED,
    grouping: state,
    name: grouping,
    rows: [
      namedRow(WRITABLE_SESSION, writable),
      namedRow(UNKNOWN_PRIORITY_SESSION, Absent),
      namedRow(READ_ONLY_SESSION, Absent),
    ],
    source,
  };
}

function branchesCell(
  grouping: string,
  state: TableGroupingState,
  readOnly: boolean,
  knownPriority: HandleState
): BranchesCell {
  return {
    grouped: state !== UNGROUPED,
    grouping: state,
    name: `${grouping}, ${readOnly ? "a read-only list" : "a writable list"}, sorted by last activity`,
    readOnly,
    rows: [
      {
        expected: knownPriority,
        id: KNOWN_PRIORITY_BRANCH.id,
        label: KNOWN_PRIORITY_BRANCH.branchName,
      },
      {
        expected: Absent,
        id: UNKNOWN_PRIORITY_BRANCH.id,
        label: UNKNOWN_PRIORITY_BRANCH.branchName,
      },
    ],
  };
}

function projectListCell(
  groupBy: ProjectListCaseInputs["groupBy"],
  sorted: boolean,
  persists: boolean,
  expected: HandleState
): ProjectListCell {
  const name = `${groupBy === "none" ? "ungrouped" : "grouped by priority"}, ${sorted ? "sorted by name" : "no sort"}, ${persists ? "the host records a band drop" : "the host records no band drop"}`;
  return {
    grouped: groupBy !== "none",
    list: {
      groupBy,
      persists,
      sorted,
      viewKey: `list-row-drag-handle-matrix-${groupBy}-${sorted}-${persists}`,
    },
    name,
    rows: [SORTED_PROJECT_HIGH, SORTED_PROJECT_LOW].map((project) =>
      namedRow(project, expected)
    ),
    sorted,
  };
}

function namedRow(
  row: { id: string; name: string },
  expected: HandleState
): HandleMatrixRow {
  return { expected, id: row.id, label: row.name };
}

function projectDetailStory(cells: readonly ProjectDetailCell[]): Story {
  return {
    parameters: {
      ...HANDLE_MATRIX_SWEEP,
      appCore: { apiRoutes: PROJECT_DETAIL_MATRIX_ROUTES },
    },
    render: () => (
      <HandleMatrixStage
        cells={cells}
        render={(cell) => (
          <ProjectDetailMatrixList
            category={cell.category}
            grouped={cell.grouped}
            sorted={cell.sorted}
            statusLocked={cell.statusLocked}
          />
        )}
      />
    ),
    play: (context) => playProjectDetailMatrix(context, cells),
  };
}

function artifactStory(cells: readonly ArtifactMatrixCell[]): Story {
  return {
    parameters: ARTIFACT_MATRIX_PARAMETERS,
    render: () => (
      <HandleMatrixStage
        cells={cells}
        render={(cell) => <ArtifactListCaseView list={cell.list} />}
      />
    ),
    play: (context) => playHandleMatrix(context, cells),
  };
}
