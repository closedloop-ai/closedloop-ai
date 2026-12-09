import {
  ArtifactSubtype,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { BranchStatus } from "@repo/api/src/types/branch";
import { BranchIdentityAvailability } from "@repo/api/src/types/branch-identity";
import { Priority } from "@repo/api/src/types/common";
import type { DocumentStatus, IssueStatus } from "@repo/api/src/types/document";
import {
  PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID,
  PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID,
} from "@repo/api/src/types/project-artifact-board-move";
import {
  ProjectArtifactPlacementKind,
  ProjectArtifactPlacementPosition,
  projectArtifactPlacementValidator,
} from "@repo/api/src/types/project-artifact-placement";
import {
  type DetailedArtifact,
  PROJECT_TREE_MAX_VISIBLE_LEVELS,
  type ProjectTreeDetailsResponse,
  TreeTruncationReason,
} from "@repo/api/src/types/project-tree";
import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import type { Meta, StoryObj } from "@storybook/react";
import { useState, useSyncExternalStore } from "react";
import {
  expect,
  fireEvent,
  screen,
  userEvent,
  waitFor,
  within,
} from "storybook/test";
import { documentCustomFieldColumnId } from "../../documents/components/documents-prototype-custom-fields";
import { IssueCreationDialog } from "../../issues/components/issue-creation/issue-creation-dialog";
import { AuthAdapterProvider } from "../../shared/auth/provider";
import { createStaticAuthAdapter } from "../../shared/auth/static-auth-adapter";
import { GenericArtifactStatus } from "../../shared/components/generic-artifact-surface/generic-artifact-status";
import { noResultsTitle } from "../../shared/components/generic-artifact-surface/preview/components/artifact-list-empty-copy";
import {
  ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY,
  TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY,
} from "../../shared/lib/feature-flags";
import type { FixtureRoute } from "../../shared/storybook/fixture-fetch";
import { ProjectArtifactList } from "./project-artifact-list";
import {
  projectStoryArtifact as artifact,
  projectStoryBaseTree as baseTree,
  projectStoryChild as child,
  createProjectStoryWorld as createStoryWorld,
  projectStoryIndependent as independent,
  projectStoryLeaf as leaf,
  type ProjectStoryMutationState as MutationState,
  PROJECT_STORY_LANE_FIELD_ID,
  PROJECT_STORY_OWNER_ID,
  PROJECT_STORY_TEAM_ID,
  PROJECT_STORY_TEAM_NAME,
  type ProjectStoryState,
  projectStoryProject as project,
  projectStoryAwaitWrite,
  projectStoryBoardLane,
  projectStoryBoardPage,
  projectStoryCustomFieldsRoute,
  projectStoryDescendantCount,
  projectStoryPeople,
  projectStoryReadRoutes,
  projectStoryWriteStatus,
  seedProjectStoryPreferences,
  projectStoryTree as storyTree,
  useProjectStoryRoute,
} from "./project-artifact-story-fixtures";

const transactionId = "77777777-7777-4777-8777-777777777777";
const FILTER_TRIGGER_NAME = /^Filter/;
const STATUS_FILTER_GROUP_NAME = /^Status/;
const IN_PROGRESS_OPTION_NAME = new RegExp(
  `^${GenericArtifactStatus.InProgress}`
);
const defaultQuery =
  "group=none&columns=owner,collaborators,status,relatedSessions,comments,updated,currentVersion,tags";
const boardQuery = `${defaultQuery.replace("group=none", "group=status")}&layout=board`;
const storyWorld = createStoryWorld();

type FixtureProps = {
  state: ProjectStoryState;
  query: string;
  projectId: string;
  preferences: "default" | "saved-columns" | "old-payload";
  organizationId: string;
  peopleOverflow: boolean;
};

function ProjectArtifactFixture(props: FixtureProps) {
  return <ProjectArtifactFixtureBody key={JSON.stringify(props)} {...props} />;
}

function ProjectArtifactFixtureBody({
  state,
  query,
  projectId,
  preferences,
  organizationId,
  peopleOverflow,
}: FixtureProps) {
  useState(() => {
    seedProjectStoryPreferences(projectId, organizationId, preferences);
    storyWorld.reset(storyTree(state), { projectId, peopleOverflow });
    return null;
  });
  const tree = useSyncExternalStore(
    storyWorld.subscribe,
    storyWorld.readTree,
    storyWorld.readTree
  );
  const [failed, setFailed] = useState(state === "error");
  const [createIssueOpen, setCreateIssueOpen] = useState(false);
  const navigated = useProjectStoryRoute({ projectId, query, tree });
  if (!navigated) {
    return null;
  }
  return (
    <AuthAdapterProvider
      adapter={createStaticAuthAdapter({ orgId: organizationId })}
    >
      <ProjectArtifactList
        failed={failed}
        loading={state === "loading"}
        onRefresh={async () => tree}
        onRequestCreate={() => setCreateIssueOpen(true)}
        onRetry={() => {
          setFailed(false);
          storyWorld.updateTree(() => baseTree);
        }}
        project={{ ...project, id: projectId }}
        teamId={PROJECT_STORY_TEAM_ID}
        tree={tree}
      />
      {createIssueOpen ? (
        <IssueCreationDialog
          fixedProject
          initialDraft={{
            projectId,
            projectName: project.name,
            teamId: PROJECT_STORY_TEAM_ID,
            teamName: PROJECT_STORY_TEAM_NAME,
          }}
          onOpenChange={setCreateIssueOpen}
          open
        />
      ) : null}
    </AuthAdapterProvider>
  );
}

const meta = {
  title: "Composites/Your Teams/Project Detail/Project Artifact List",
  component: ProjectArtifactFixture,
  tags: ["stable", "autodocs"],
  parameters: {
    layout: "fullscreen",
    appCore: { apiRoutes: storyRoutes("success") },
  },
  args: {
    state: "populated",
    query: defaultQuery,
    projectId: project.id,
    preferences: "default",
    organizationId: "org_test",
    peopleOverflow: false,
  },
  argTypes: {
    state: {
      control: "select",
      options: [
        "populated",
        "loading",
        "empty",
        "error",
        "truncated",
        "external-parent",
        "source-managed",
        "in-progress-descendant",
      ],
    },
    query: { control: "text" },
    projectId: { control: "text" },
    organizationId: { control: "text" },
    peopleOverflow: { control: "boolean" },
    preferences: {
      control: "select",
      options: ["default", "saved-columns", "old-payload"],
    },
  },
} satisfies Meta<typeof ProjectArtifactFixture>;
export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
export const Loading: Story = { args: { state: "loading" } };
export const Empty: Story = {
  args: { state: "empty" },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText("No artifacts yet")
    ).toBeVisible();
  },
};
export const EmptyBoardLanes: Story = {
  args: { state: "empty", query: "layout=board&group=status&emptyGroups=true" },
};
export const NoMatches: Story = {
  args: { query: `${defaultQuery}&statuses=${ARTIFACT_STATUS_ROOT.Canceled}` },
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText(noResultsTitle("artifacts"))
    ).toBeVisible();
  },
};
export const ErrorState: Story = {
  name: "Error",
  args: { state: "error" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText("Couldn't load artifacts")
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Try again" }));
    await expect(await canvas.findByText("Delivery plan")).toBeVisible();
  },
};
export const ManualOrdering: Story = {
  parameters: {
    appCore: {
      apiRoutes: storyRoutes("success"),
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const firstRoot = (
      await canvas.findByText("Delivery plan")
    ).closest<HTMLElement>("[role='row']");
    if (!firstRoot) {
      throw new Error("Expected the hierarchy root row");
    }
    await expect(
      canvas.queryByText("Implement project surface")
    ).not.toBeInTheDocument();
    await userEvent.click(
      within(firstRoot).getByRole("button", { name: "Expand row" })
    );
    await expect(
      await canvas.findByText("Implement project surface")
    ).toBeVisible();
    await userEvent.click(
      within(firstRoot).getByRole("button", { name: "Collapse row" })
    );
    await expect(
      canvas.queryByText("Implement project surface")
    ).not.toBeInTheDocument();
  },
};
export const Truncated: Story = { args: { state: "truncated" } };
export const ExternalParent: Story = { args: { state: "external-parent" } };
export const SourceManagedStatus: Story = { args: { state: "source-managed" } };
export const RootOnlyBoard: Story = {
  args: { query: boardQuery },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("Delivery plan")).toBeVisible();
    await expect(canvas.getByText("Independent issue")).toBeVisible();
    await expect(
      canvas.queryByText("Verify both shells")
    ).not.toBeInTheDocument();
  },
};
export const GroupedBoardFields: Story = {
  args: { query: boardQuery },
};
export const BoardGroupedByPriority: Story = {
  args: { query: boardQuery.replace("group=status", "group=priority") },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("Delivery plan")).toBeVisible();
    await expect(
      within(projectStoryBoardLane(canvasElement, Priority.High)).getByText(
        "Independent issue"
      )
    ).toBeVisible();
    await expect(
      within(
        projectStoryBoardLane(
          canvasElement,
          PROJECT_ARTIFACT_BOARD_NO_PRIORITY_LANE_ID
        )
      ).getByText("Delivery plan")
    ).toBeVisible();
    await expect(
      canvasElement.querySelector(
        `[data-artifact-board-lane="${ARTIFACT_STATUS_ROOT.Todo}"]`
      )
    ).toBeNull();
  },
};
export const BoardGroupedByOwner: Story = {
  args: { query: boardQuery.replace("group=status", "group=owner") },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await canvas.findByText("Delivery plan")).toBeVisible();
    await expect(
      within(
        projectStoryBoardLane(
          canvasElement,
          PROJECT_ARTIFACT_BOARD_UNASSIGNED_LANE_ID
        )
      ).getByText("Delivery plan")
    ).toBeVisible();
    await expect(
      within(
        projectStoryBoardLane(canvasElement, PROJECT_STORY_OWNER_ID)
      ).getByText("Independent issue")
    ).toBeVisible();
    await expect(
      canvasElement.querySelector(
        `[data-artifact-board-lane="${ARTIFACT_STATUS_ROOT.Todo}"]`
      )
    ).toBeNull();
  },
};
export const BoardGroupedByCustomField: Story = {
  args: {
    query: boardQuery.replace(
      "group=status",
      `group=${documentCustomFieldColumnId(PROJECT_STORY_LANE_FIELD_ID)}`
    ),
  },
  parameters: {
    appCore: {
      apiRoutes: [projectStoryCustomFieldsRoute, ...storyRoutes("success")],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const alpha = await canvas.findByRole("group", { name: "Alpha" });
    await expect(within(alpha).getByText("Delivery plan")).toBeVisible();
    await expect(
      within(canvas.getByRole("group", { name: "No value" })).getByText(
        "Independent issue"
      )
    ).toBeVisible();
  },
};
// Preview: table-page-size-ladder is off in production
export const RowsPerPageLadder: Story = {
  tags: ["!stable", "preview"],
  parameters: {
    appCore: {
      apiRoutes: storyRoutes("success"),
      enabledFlags: [TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("combobox", { name: "Rows per page" })
    );
    await expect(
      await screen.findByRole("option", { name: "500 / page" })
    ).toBeVisible();
  },
};
export const MultiSelectedBoardRoots: Story = {
  args: { query: boardQuery },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const first = (await canvas.findByText("Delivery plan")).closest(
      "[data-artifact-board-card]"
    );
    const last = canvas
      .getByText("Independent issue")
      .closest("[data-artifact-board-card]");
    if (!(first && last)) {
      throw new Error("Expected real board card selection targets");
    }
    fireEvent.click(first);
    fireEvent.click(last, { ctrlKey: true });
    const selectionActions = canvasElement.querySelector<HTMLElement>(
      "[data-preserve-artifact-selection]"
    );
    if (!selectionActions) {
      throw new Error("Expected the board selection actions");
    }
    await expect(
      within(selectionActions).getByText("2 artifacts selected")
    ).toBeVisible();
    await expect(
      within(selectionActions).getByRole("button", { name: "Clear selection" })
    ).toBeVisible();
  },
};
export const CollaboratorOverflow: Story = { args: { peopleOverflow: true } };
export const SelectedRange: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const first = await canvas.findByText("Delivery plan");
    for (let level = 0; level < PROJECT_TREE_MAX_VISIBLE_LEVELS; level++) {
      for (const expand of canvas.queryAllByRole("button", {
        name: "Expand row",
      })) {
        await userEvent.click(expand);
      }
    }
    await expect(await canvas.findByText("Verify both shells")).toBeVisible();
    await userEvent.click(first.closest("[data-grid-row-id]") ?? first);
    await expect(
      canvas.getByRole("toolbar", { name: "1 artifact selected" })
    ).toBeVisible();
    const last = canvas.getByText("Independent issue");
    fireEvent.click(last.closest("[data-grid-row-id]") ?? last, {
      shiftKey: true,
    });
    await expect(
      canvas.getByRole("toolbar", { name: "5 artifacts selected" })
    ).toBeVisible();
  },
};
export const EditableArtifacts: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await editFirstTitle(canvasElement);
    await expect(
      await canvas.findByText("Updated delivery plan")
    ).toBeVisible();
  },
};
export const InlineIssueCreation: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      await canvas.findByRole("button", { name: "Add issue" })
    );
    await userEvent.type(
      await canvas.findByRole("textbox", { name: "Add issue name" }),
      "New inline issue{Enter}"
    );
    await expect(await canvas.findByText("New inline issue")).toBeVisible();
    const next = await canvas.findByRole("textbox", { name: "Add issue name" });
    await userEvent.type(next, "{Escape}");
    await expect(
      canvas.queryByRole("textbox", { name: "Add issue name" })
    ).not.toBeInTheDocument();
  },
};
export const PendingSave: Story = {
  parameters: { appCore: { apiRoutes: storyRoutes("pending") } },
  play: async ({ canvasElement }) => editFirstTitle(canvasElement),
};
export const FailedSave: Story = {
  parameters: { appCore: { apiRoutes: storyRoutes("failure") } },
  play: async ({ canvasElement }) => editFirstTitle(canvasElement),
};
export const ConflictRecovery: Story = {
  parameters: { appCore: { apiRoutes: storyRoutes("conflict") } },
  play: async ({ canvasElement }) => editFirstTitle(canvasElement),
};
export const ExactUrlOverrides: Story = {
  args: {
    query:
      "columns=owner,collaborators,status,relatedSessions,comments,updated,currentVersion,tags&metrics=project-completion,artifact-count,estimated-total-cost,metric-five&layout=list&group=none&range=7d",
  },
};
export const UnknownOldFields: Story = {
  args: {
    query:
      "columns=retired-field,status&metrics=retired-metric,artifact-count&group=retired-group&range=7d",
  },
};
export const ColumnOverflow: Story = {
  parameters: {
    viewport: {
      options: {
        "390-844": {
          name: "390-844",
          styles: { width: "390px", height: "844px" },
          type: "mobile",
        },
      },
    },
  },
  globals: { viewport: { value: "390-844" } },
  args: { query: `${defaultQuery},priority,parent` },
};
export const SavedColumnsRestore: Story = {
  args: { preferences: "saved-columns", query: "group=none" },
};
export const OldStoredPayload: Story = {
  args: { preferences: "old-payload", query: "group=none" },
};
export const FilteredDescendant: Story = {
  args: { state: "in-progress-descendant" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const page = within(globalThis.document.body);
    await expect(await canvas.findByText("Independent issue")).toBeVisible();
    await userEvent.click(
      canvas.getAllByRole("button", { name: FILTER_TRIGGER_NAME })[0]!
    );
    await userEvent.click(
      within(
        await page.findByRole("dialog", { name: FILTER_TRIGGER_NAME })
      ).getByRole("button", { name: "Add filter" })
    );
    await userEvent.click(
      await page.findByRole("menuitem", { name: STATUS_FILTER_GROUP_NAME })
    );
    await userEvent.click(
      await page.findByRole("menuitem", { name: IN_PROGRESS_OPTION_NAME })
    );
    await userEvent.keyboard("{Escape}{Escape}{Escape}");
    await expect(await canvas.findByText("Verify both shells")).toBeVisible();
    await expect(canvas.getByText("Delivery plan")).toBeVisible();
    await waitFor(() =>
      expect(canvas.queryByText("Independent issue")).not.toBeInTheDocument()
    );
  },
};
export const KeyboardMoveUndo: Story = {
  args: { query: `${defaultQuery}&layout=list` },
  parameters: {
    appCore: {
      apiRoutes: storyRoutes("success"),
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const handle = await canvas.findByRole("button", {
      name: manualReorderHandleLabel("ISS-4"),
    });
    handle.focus();
    fireEvent.keyDown(handle, { key: "ArrowUp", ctrlKey: true });
    await waitFor(() => expect(storyWorld.placementRequestCount()).toBe(1));
    await waitFor(() =>
      expect(storyWorld.readTree().projectVersion).toBe("version-2")
    );
    await waitFor(() =>
      expect(canvasElement.querySelector("[data-grid-row-id]")).toHaveAttribute(
        "data-grid-row-id",
        independent.id
      )
    );
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(canvasElement.querySelector("[data-grid-row-id]")).toHaveAttribute(
        "data-grid-row-id",
        artifact.id
      )
    );
  },
};
export const MoveWithDescendantsToast: Story = {
  args: { query: `${defaultQuery}&layout=list` },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const handle = await canvas.findByRole("button", {
      name: manualReorderHandleLabel(artifact.slug ?? ""),
    });
    handle.focus();
    fireEvent.keyDown(handle, { key: "ArrowDown", ctrlKey: true });
    await expect(
      await screen.findByText("Moved with 3 descendants")
    ).toBeVisible();
    await expect(screen.getByRole("button", { name: "Undo" })).toBeVisible();
  },
};
// Preview: artifact-bulk-action-bar is off in production
export const BulkMoveToProject: Story = {
  tags: ["!stable", "preview"],
  args: { query: `${defaultQuery}&layout=list` },
  parameters: {
    appCore: {
      apiRoutes: storyRoutes("success"),
      enabledFlags: [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const first = await canvas.findByText("Delivery plan");
    await userEvent.click(first.closest("[data-grid-row-id]") ?? first);
    await userEvent.click(
      await canvas.findByRole("button", { name: "Move to Project" })
    );
    await expect(
      await screen.findByRole("dialog", { name: "Move to Project" })
    ).toBeVisible();
  },
};
export const SavedViewRestore: Story = {
  args: { query: "group=none&columns=updated" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      (
        await canvas.findAllByRole("button", {
          expanded: false,
          name: "Default view",
        })
      )[0]!
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Save current view" })
    );
    await userEvent.type(
      await screen.findByRole("textbox", { name: "View name" }),
      "Project review"
    );
    await userEvent.click(
      within(screen.getByRole("dialog")).getByRole("button", {
        name: "Save view",
      })
    );
    await userEvent.click(
      (
        await canvas.findAllByRole("button", {
          expanded: false,
          name: "Project review",
        })
      )[0]!
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Default view" })
    );
    await userEvent.click(
      (
        await canvas.findAllByRole("button", {
          expanded: false,
          name: "Default view",
        })
      )[0]!
    );
    await userEvent.click(
      await screen.findByRole("menuitem", { name: "Project review" })
    );
    await expect(
      canvas.getAllByRole("button", {
        expanded: false,
        name: "Project review",
      })[0]
    ).toBeVisible();
  },
};
export const OtherOrganization: Story = {
  args: { organizationId: "org_other", query: "group=none" },
};
export const OtherProject: Story = {
  args: { projectId: "88888888-8888-4888-8888-888888888888" },
};

function storyRoutes(mutationState: MutationState): FixtureRoute[] {
  return [
    ...projectStoryReadRoutes({
      people: () => (storyWorld.peopleOverflow() ? projectStoryPeople() : []),
      projectId: () => storyWorld.projectId(),
      projectVersion: () => storyWorld.readTree().projectVersion,
    }),
    {
      method: "POST",
      path: "/documents/costs",
      respond: () => ({ artifacts: [] }),
    },
    { method: "GET", path: "/documents", respond: () => [] },
    {
      method: "POST",
      path: "/documents",
      status: projectStoryWriteStatus(mutationState),
      respond: async ({ body }) => {
        await projectStoryAwaitWrite(mutationState);
        const title =
          body &&
          typeof body === "object" &&
          "title" in body &&
          typeof body.title === "string"
            ? body.title
            : "";
        const created = {
          ...independent,
          id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
          slug: "ISS-5",
          name: title,
        };
        storyWorld.updateTree((current) => ({
          ...current,
          nodes: [...current.nodes, { root: created, children: [] }],
        }));
        return { id: created.id };
      },
    },
    {
      method: "PUT",
      path: "/documents/*",
      status: projectStoryWriteStatus(mutationState),
      respond: async ({ pathname, body }) => {
        await projectStoryAwaitWrite(mutationState);
        const id = pathname.split("/").at(-1);
        storyWorld.updateTree((current) => ({
          ...current,
          nodes: current.nodes.map((node) => ({
            root: updateStoryArtifact(node.root, id, body),
            children: node.children.map((item) => ({
              ...item,
              ...updateStoryArtifact(item, id, body),
            })),
          })),
        }));
        return { id };
      },
    },
    {
      method: "GET",
      path: `/projects/${project.id}/artifacts/board`,
      respond: ({ searchParams }) =>
        projectStoryBoardPage(storyWorld.readTree(), searchParams),
    },
    {
      method: "POST",
      path: `/projects/${project.id}/artifacts/placement`,
      status: projectStoryWriteStatus(mutationState),
      respond: async ({ body }) => {
        storyWorld.recordPlacementRequest();
        await projectStoryAwaitWrite(mutationState);
        const input = projectArtifactPlacementValidator.parse(body);
        const revision = storyWorld.applyPlacement(
          input.kind === ProjectArtifactPlacementKind.Undo
        );
        const projectId = storyWorld.projectId();
        return {
          placed: true,
          transactionId,
          affectedArtifactIds: [artifact.id, independent.id],
          affectedProjectIds: [projectId],
          descendantCount:
            input.kind === ProjectArtifactPlacementKind.Place
              ? projectStoryDescendantCount(
                  storyWorld.readTree(),
                  input.sourceArtifactIds
                )
              : 0,
          projectVersions: { [projectId]: `version-${revision}` },
          placement:
            input.kind === ProjectArtifactPlacementKind.Place
              ? {
                  sourceArtifactIds: input.sourceArtifactIds,
                  destinationProjectId: input.destinationProjectId,
                  position: input.position,
                  ...(input.targetArtifactId
                    ? { targetArtifactId: input.targetArtifactId }
                    : {}),
                }
              : {
                  sourceArtifactIds: [independent.id],
                  destinationProjectId: projectId,
                  position: ProjectArtifactPlacementPosition.Root,
                },
          replayed: false,
          undoAvailable: input.kind === ProjectArtifactPlacementKind.Place,
        };
      },
    },
  ];
}

function updateStoryArtifact<T extends typeof artifact>(
  source: T,
  id: string | undefined,
  body: unknown
): T {
  if (source.id !== id || !body || typeof body !== "object") {
    return source;
  }
  const patch = body as {
    title?: string;
    status?: DocumentStatus | IssueStatus;
  };
  return {
    ...source,
    ...(patch.title ? { name: patch.title } : {}),
    ...(patch.status ? { status: patch.status } : {}),
  };
}

async function editFirstTitle(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  await userEvent.click(
    await canvas.findByRole("button", { name: "Edit artifact name for PRD-1" })
  );
  const editor = canvas.getByRole("textbox", {
    name: "Edit artifact name for PRD-1",
  });
  await userEvent.clear(editor);
  await userEvent.type(editor, "Updated delivery plan{Enter}");
}
