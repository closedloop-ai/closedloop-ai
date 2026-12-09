import {
  BATCH_ITEM_FAILURE_MESSAGE,
  BatchItemFailureCode,
} from "@repo/api/src/types/batch-mutation-result";
import { SessionListField } from "@repo/api/src/types/list-query-fields";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TagEntityType } from "@repo/api/src/types/tag";
import { SESSIONS_NOUN } from "@repo/app/agents/lib/sessions-noun";
import {
  SESSIONS_HARNESS_COLUMN_ID,
  SESSIONS_PROJECTS_COLUMN_LABEL,
  SESSIONS_STATUS_COLUMN_ID,
} from "@repo/app/agents/lib/sessions-table-columns";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { selectionSentence } from "@repo/app/shared/components/generic-artifact-surface/bulk-action-bar";
import { pagedListUiCellIdFromKeys } from "@repo/app/shared/hooks/use-paged-list-cells";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import {
  BULK_REMOVE_TAG_ACTION_LABEL,
  BULK_TAG_ACTION_LABEL,
} from "@repo/app/tags/lib/bulk-tag-labels";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { GRID_TABLE_SCROLL_BAND_TEST_ID } from "@repo/design-system/components/ui/grid-table-list-surface";
import type { Meta, StoryObj } from "@storybook/react";
import { act } from "react";
import {
  expect,
  fireEvent,
  screen,
  userEvent,
  waitFor,
  within,
} from "storybook/test";
import { MINIMAL_VIEWPORTS } from "storybook/viewport";
import SessionsPage from "@/app/(authenticated)/[orgSlug]/sessions/page";
import { rightClickRow } from "../support/row-context-menu-pointer";
import {
  addFixtureTag,
  bulkTagFixtureTag,
  bulkTaggedIds,
  bulkTagRoutes,
  bulkTagWrites,
  deselectListRow,
  expectListRowTagMembership,
  findListCard,
  listRendersCards,
  removeFixtureTag,
  resetBulkTagFixture,
  retryFixtureTag,
  selectListRows,
  withBulkTagState,
} from "./fixtures/bulk-tag-fixtures";
import { sessionListResponse } from "./fixtures/live-app-fixtures";
import { projectsFixture } from "./fixtures/projects-fixtures";
import {
  filedSessionProject,
  filedSessionRows,
  listedSessionProject,
  SELECTED_SESSION_IDS,
  sessionGridPreferenceRoutes,
  sessionListRoute,
  sessionProjectClearFixture,
  sessionProjectsRoute,
} from "./fixtures/session-project-fixtures";
import {
  expectSessionProjects,
  openSessionProjectPicker,
  REMOVE_PROJECT_OPTION,
  removeSessionProjectsAndUndo,
  sessionRow,
  showSessionColumn,
} from "./fixtures/session-project-plays";
import {
  expectLoadingOnlyUnder,
  groupedPath,
  heldNextPageList,
} from "./fixtures/sessions-held-page-fixtures";
import {
  keysetReadFiltersOn,
  sessionsListFixtureBody,
} from "./fixtures/sessions-keyset-fixtures";
import {
  sessionsListApiRoutes,
  sessionsListRowsFixture,
  sessionsUsageEmptyFixture,
} from "./fixtures/sessions-list-fixtures";
import { LivePage } from "./live-page";
import {
  expectActiveNavItem,
  LIVE_ORG_SLUG,
  narrowStoryViewport,
  withLiveRoute,
} from "./live-route";
import { headerTemplateTracks } from "./narrow-pinned-name";

const SESSIONS_PATH = `/${LIVE_ORG_SLUG}/sessions`;

function withRoutes(overrides: FixtureRoute[]): FixtureRoute[] {
  return [...overrides, ...sessionsListApiRoutes];
}

function failing(path: string): FixtureRoute {
  return { method: "GET", path, respond: () => null, status: 500 };
}

function pending(path: string): FixtureRoute {
  return { method: "GET", path, respond: () => new Promise(() => undefined) };
}

function listOf(rows: typeof sessionsListRowsFixture): FixtureRoute {
  return sessionListRoute(() => rows);
}

const emptyUsage: FixtureRoute = {
  method: "GET",
  path: "/agent-sessions/usage",
  respond: () => sessionsUsageEmptyFixture,
};

function connectedAgent(hasConnectedAgent: boolean): FixtureRoute {
  return {
    method: "GET",
    path: "/compute-targets/has-connected-agent",
    respond: () => ({ hasConnectedAgent }),
  };
}

const ACTIVE_STATUS_PATTERN = new RegExp(
  artifactStatusLabel(sessionStatusView("status-label", SESSION_STATUS.ACTIVE))
);
const NO_SELECTION = "No sessions selected";
const ONE_SESSION_SELECTED = selectionSentence(1, SESSIONS_NOUN);
const TWO_SESSIONS_SELECTED = selectionSentence(2, SESSIONS_NOUN);
const FAVORITE_SESSIONS = "Favorite sessions";
const PARTIAL_FAVORITE_RECEIPT =
  "Added to favorites for 1 of 2 sessions. 1 failed.";

const OTHER_SESSION_ID = sessionsListRowsFixture[2]?.id;
if (!OTHER_SESSION_ID) {
  throw new Error("Expected a third Sessions fixture row");
}

type DeferredFavoriteWrite = {
  promise: Promise<unknown>;
  reject: (reason?: unknown) => void;
  resolve: (value: unknown) => void;
};

let favoriteWrites: DeferredFavoriteWrite[] = [];

const ADD_TAG_PARAMETERS = {
  appCore: {
    apiRoutes: withRoutes([
      ...bulkTagRoutes,
      {
        method: "GET",
        path: "/agent-sessions",
        respond: ({ searchParams }) =>
          sessionsListFixtureBody(
            searchParams,
            sessionListResponse(
              sessionsListRowsFixture.map((item) =>
                withBulkTagState(item, item.id)
              )
            )
          ),
      },
    ]),
    enabledFlags: [],
  },
};

// No controls: each state is a fixture-driven live page.
const GROUP_COLLAPSE_PARAMETERS = {
  appCore: {
    apiRoutes: withRoutes([
      ...bulkTagRoutes,
      listOf(
        sessionsListRowsFixture
          .slice(0, 2)
          .map((item) => withBulkTagState(item, item.id))
      ),
    ]),
    enabledFlags: [],
  },
};

const ONE_PROJECT_REMOVED = sessionProjectClearFixture(
  SELECTED_SESSION_IDS.slice(0, 1)
);
const NO_PROJECT_REMOVED = sessionProjectClearFixture([]);
const PARTIAL_PROJECT_UNDO = sessionProjectClearFixture(
  SELECTED_SESSION_IDS,
  SELECTED_SESSION_IDS[0]
);

const CLAUDE_CODE_HARNESS = "claude-code";
const CODEX_HARNESS = "codex";

const meta = {
  title: "Surfaces/Artifacts/Sessions/Sessions List",
  tags: ["stable"],
  decorators: [withLiveRoute],
  render: () => (
    <LivePage activePath="/sessions">
      <SessionsPage />
    </LivePage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    liveRoute: { path: SESSIONS_PATH },
    appCore: { apiRoutes: sessionsListApiRoutes },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [firstRow] = sessionsListRowsFixture;
    if (!firstRow) {
      throw new Error("The narrow Sessions story needs one fixture row");
    }
    await expect(
      await canvas.findByText(firstRow.name ?? "", {}, { timeout: 10_000 })
    ).toBeVisible();
    await expect(document.documentElement).not.toHaveClass("dark");
    await expect(
      canvas.getByRole("heading", { name: "Sessions" })
    ).toBeVisible();
    await expect(
      canvas.getByRole("link", { name: firstRow?.name })
    ).toBeVisible();
    await expectActiveNavItem(canvasElement, "Sessions");
    await expect(
      canvas.getByTestId(GRID_TABLE_SCROLL_BAND_TEST_ID)
    ).toHaveClass("flex-1", "overflow-auto");
    // ISS-14491 Q-006: a right-click opens the row's own menu.
    await rightClickRow(sessionRow(canvasElement, firstRow.id));
    const items = await screen.findAllByRole("menuitem");
    await expect(items.map((item) => item.textContent)).toEqual([
      "Open detail",
      "Open in new tab",
      "Copy link",
    ]);
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  },
};

export const Loading: Story = {
  parameters: {
    appCore: {
      apiRoutes: withRoutes([
        pending("/agent-sessions/usage"),
        pending("/agent-sessions"),
      ]),
    },
  },
};

export const LoadingSummary: Story = {
  parameters: {
    appCore: { apiRoutes: withRoutes([pending("/agent-sessions/usage")]) },
  },
};

export const LoadingUnderBand: Story = {
  parameters: {
    liveRoute: {
      path: groupedPath(SESSIONS_PATH, [SESSIONS_STATUS_COLUMN_ID]),
    },
    appCore: {
      apiRoutes: withRoutes([heldNextPageList(SESSION_STATUS.INACTIVE)]),
    },
  },
  play: ({ canvasElement }) =>
    expectLoadingOnlyUnder(
      canvasElement,
      pagedListUiCellIdFromKeys(SESSION_STATUS.INACTIVE),
      pagedListUiCellIdFromKeys(SESSION_STATUS.ACTIVE)
    ),
};

export const LoadingUnderSubgroup: Story = {
  parameters: {
    liveRoute: {
      path: groupedPath(SESSIONS_PATH, [
        SESSIONS_STATUS_COLUMN_ID,
        SESSIONS_HARNESS_COLUMN_ID,
      ]),
    },
    appCore: {
      apiRoutes: withRoutes([
        heldNextPageList(SESSION_STATUS.INACTIVE, CLAUDE_CODE_HARNESS),
      ]),
    },
  },
  play: ({ canvasElement }) =>
    expectLoadingOnlyUnder(
      canvasElement,
      pagedListUiCellIdFromKeys(SESSION_STATUS.INACTIVE, CLAUDE_CODE_HARNESS),
      pagedListUiCellIdFromKeys(SESSION_STATUS.INACTIVE, CODEX_HARNESS)
    ),
};

export const Empty: Story = {
  parameters: {
    appCore: {
      apiRoutes: withRoutes([emptyUsage, listOf([]), connectedAgent(true)]),
    },
  },
};

export const NoMatches: Story = {
  parameters: {
    liveRoute: { path: `${SESSIONS_PATH}?status=${SESSION_STATUS.ERROR}` },
    appCore: {
      apiRoutes: withRoutes([emptyUsage, listOf([]), connectedAgent(true)]),
    },
  },
};

export const ErrorState: Story = {
  name: "Error",
  parameters: {
    appCore: { apiRoutes: withRoutes([failing("/agent-sessions")]) },
  },
};

export const NotConnected: Story = {
  parameters: {
    appCore: {
      apiRoutes: withRoutes([emptyUsage, listOf([]), connectedAgent(false)]),
    },
  },
};

export const NothingInRange: Story = {
  parameters: {
    appCore: {
      apiRoutes: withRoutes([
        emptyUsage,
        {
          method: "GET",
          path: "/agent-sessions",
          respond: ({ searchParams }) =>
            sessionsListFixtureBody(
              searchParams,
              searchParams.has("startDate") ||
                keysetReadFiltersOn(searchParams, SessionListField.LastActivity)
                ? sessionListResponse([])
                : sessionListResponse(sessionsListRowsFixture)
            ),
        },
        connectedAgent(true),
      ]),
    },
  },
};

export const SummaryUnavailable: Story = {
  parameters: {
    appCore: { apiRoutes: withRoutes([failing("/agent-sessions/usage")]) },
  },
};

export const AddTagPartialFailure: Story = {
  beforeEach: () => resetBulkTagFixture(SELECTED_SESSION_IDS.slice(1)),

  parameters: { ...ADD_TAG_PARAMETERS, storySweep: { coverageMs: 8000 } },
  play: async ({ canvasElement }) => {
    await selectListRows(canvasElement, SELECTED_SESSION_IDS);
    await addFixtureTag();
    await expect(
      await screen.findByText(
        BATCH_ITEM_FAILURE_MESSAGE[BatchItemFailureCode.ArtifactsNotFound]
      )
    ).toBeInTheDocument();
    await expect(
      within(canvasElement).getByRole("toolbar", {
        name: TWO_SESSIONS_SELECTED,
      })
    ).toBeInTheDocument();
  },
};

export const WithActiveFilters: Story = {
  parameters: {
    liveRoute: { path: `${SESSIONS_PATH}?status=${SESSION_STATUS.INACTIVE}` },
    appCore: {
      apiRoutes: withRoutes([
        listOf(
          sessionsListRowsFixture.filter(
            (item) => item.status === SESSION_STATUS.INACTIVE
          )
        ),
      ]),
    },
  },
};

export const OwnerScope: Story = {
  parameters: {
    liveRoute: { path: `${SESSIONS_PATH}?userId=user-priya` },
    appCore: {
      apiRoutes: withRoutes([
        listOf(
          sessionsListRowsFixture.filter(
            (item) => item.user?.id === "user-priya"
          )
        ),
      ]),
    },
  },
};

export const RowsSelected: Story = {
  beforeEach: () => resetBulkTagFixture(),
  parameters: ADD_TAG_PARAMETERS,
  play: async ({ canvasElement }) => {
    await selectListRows(canvasElement, SELECTED_SESSION_IDS);
    const rail = within(canvasElement).getByRole("toolbar", {
      name: selectionSentence(SELECTED_SESSION_IDS.length, SESSIONS_NOUN),
    });
    await expect(
      within(rail).getByRole("button", { name: BULK_TAG_ACTION_LABEL })
    ).toBeInTheDocument();
    await expect(
      within(rail).getByRole("button", { name: BULK_REMOVE_TAG_ACTION_LABEL })
    ).toBeInTheDocument();
    // ISS-14491 Q-006: a right-click on a selected row acts on the selection.
    await rightClickRow(
      sessionRow(canvasElement, SELECTED_SESSION_IDS[0] ?? "")
    );
    await expect(
      await screen.findByRole("menuitem", { name: "Copy links" })
    ).toBeVisible();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  },
};

export const AddTag: Story = {
  beforeEach: () => resetBulkTagFixture(),

  parameters: { ...ADD_TAG_PARAMETERS, storySweep: { coverageMs: 8000 } },
  play: async ({ canvasElement }) => {
    await selectListRows(canvasElement, SELECTED_SESSION_IDS);
    await addFixtureTag();
    await waitFor(() => expect(bulkTagWrites()).toHaveLength(1));

    await expect(
      within(canvasElement).getByRole("toolbar", {
        name: TWO_SESSIONS_SELECTED,
      })
    ).toBeInTheDocument();
    await expect(bulkTagWrites()).toEqual([
      {
        entityIds: SELECTED_SESSION_IDS,
        entityType: TagEntityType.Artifact,
        tagId: bulkTagFixtureTag.id,
      },
    ]);
  },
};

export const RemoveTag: Story = {
  beforeEach: () => resetBulkTagFixture([], SELECTED_SESSION_IDS),

  parameters: { ...ADD_TAG_PARAMETERS, storySweep: { coverageMs: 8000 } },
  play: async ({ canvasElement }) => {
    await selectListRows(canvasElement, SELECTED_SESSION_IDS);
    await removeFixtureTag();
    await waitFor(() => expect(bulkTagWrites()).toHaveLength(1));
    for (const id of SELECTED_SESSION_IDS) {
      await expectListRowTagMembership(canvasElement, id, false);
    }
  },
};

export const RemoveTagNotPresent: Story = {
  beforeEach: () => resetBulkTagFixture([], SELECTED_SESSION_IDS.slice(0, 1)),

  parameters: { ...ADD_TAG_PARAMETERS, storySweep: { coverageMs: 8000 } },
  play: async ({ canvasElement }) => {
    await selectListRows(canvasElement, SELECTED_SESSION_IDS);
    await removeFixtureTag();
    await waitFor(() => expect(bulkTagWrites()).toHaveLength(1));
    for (const id of SELECTED_SESSION_IDS) {
      await expectListRowTagMembership(canvasElement, id, false);
    }
  },
};

export const RemoveTagPartialFailure: Story = {
  beforeEach: () =>
    resetBulkTagFixture(SELECTED_SESSION_IDS.slice(1), SELECTED_SESSION_IDS),

  parameters: { ...ADD_TAG_PARAMETERS, storySweep: { coverageMs: 15_000 } },
  play: async ({ canvasElement }) => {
    await showSessionColumn(canvasElement, "Tags");
    for (const id of SELECTED_SESSION_IDS) {
      await expectListRowTagMembership(canvasElement, id, true);
    }
    await selectListRows(canvasElement, SELECTED_SESSION_IDS);
    await removeFixtureTag();
    await expect(
      await screen.findByText(
        BATCH_ITEM_FAILURE_MESSAGE[BatchItemFailureCode.ArtifactsNotFound]
      )
    ).toBeInTheDocument();
    await waitFor(() => expect(bulkTagWrites()).toHaveLength(1));
    await expect(bulkTaggedIds()).toEqual([SELECTED_SESSION_IDS[1]]);
    await expectListRowTagMembership(
      canvasElement,
      SELECTED_SESSION_IDS[0] ?? "",
      false
    );
    await expectListRowTagMembership(
      canvasElement,
      SELECTED_SESSION_IDS[1] ?? "",
      true
    );
    await expect(
      within(canvasElement).getByRole("toolbar", {
        name: selectionSentence(SELECTED_SESSION_IDS.length, SESSIONS_NOUN),
      })
    ).toBeInTheDocument();
    await deselectListRow(canvasElement, SELECTED_SESSION_IDS[0] ?? "");
    await expect(
      within(canvasElement).getByRole("toolbar", {
        name: selectionSentence(1, SESSIONS_NOUN),
      })
    ).toBeInTheDocument();
    await retryFixtureTag();
    await waitFor(() => expect(bulkTagWrites()).toHaveLength(2));
    await expect(bulkTagWrites()[1]?.entityIds).toEqual([
      SELECTED_SESSION_IDS[1],
    ]);
    await expectListRowTagMembership(
      canvasElement,
      SELECTED_SESSION_IDS[1] ?? "",
      false
    );
    await expect(
      within(canvasElement).queryByRole("toolbar", {
        name: selectionSentence(1, SESSIONS_NOUN),
      })
    ).toBeNull();
    await expect(
      screen.queryByText(
        BATCH_ITEM_FAILURE_MESSAGE[BatchItemFailureCode.ArtifactsNotFound]
      )
    ).toBeNull();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  },
};

export const MoveToProjectPicker: Story = {
  parameters: {
    appCore: {
      apiRoutes: withRoutes([sessionProjectsRoute, listOf(filedSessionRows)]),
      enabledFlags: [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY],
    },
  },
  play: async ({ canvasElement }) => {
    const remove = await openSessionProjectPicker(canvasElement);
    const list = remove.parentElement;
    if (!list) {
      throw new Error("Expected the Move to Project options");
    }
    await expect(
      Array.from(list.children).map((option) => option.textContent?.trim())
    ).toEqual([
      ...projectsFixture.map((project) => project.name),
      REMOVE_PROJECT_OPTION,
    ]);

    const label = remove.querySelector("span");
    if (!label) {
      throw new Error("Expected the Remove project label span");
    }

    if (!globalThis.navigator.userAgent.includes("jsdom")) {
      await expect(label.getBoundingClientRect().width).toBeGreaterThan(0);
      const resting = getComputedStyle(label).color;
      const reference = label.ownerDocument.createElement("span");
      reference.style.color = "var(--foreground)";
      label.append(reference);
      const foreground = getComputedStyle(reference).color;
      reference.remove();
      await expect(foreground).not.toBe(resting);
      remove.focus();
      await waitFor(() =>
        expect(getComputedStyle(label).color).toBe(foreground)
      );
    }
  },
};

export const RemoveProjectOneRemoved: Story = {
  beforeEach: ONE_PROJECT_REMOVED.reset,
  parameters: {
    appCore: {
      apiRoutes: withRoutes(ONE_PROJECT_REMOVED.routes),
      enabledFlags: [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY],
    },
  },
  play: async ({ canvasElement }) => {
    await removeSessionProjectsAndUndo(
      canvasElement,
      "Project removed from 1 session"
    );
    await expectSessionProjects(canvasElement, [
      filedSessionProject.name,
      null,
    ]);
  },
};

export const RemoveProjectAlreadyClear: Story = {
  beforeEach: NO_PROJECT_REMOVED.reset,
  parameters: {
    appCore: {
      apiRoutes: withRoutes(NO_PROJECT_REMOVED.routes),
      enabledFlags: [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY],
    },
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(await openSessionProjectPicker(canvasElement));
    await expect(
      await screen.findByText("Couldn't remove project")
    ).toBeVisible();
    await expect(
      screen.queryByRole("button", { name: "Undo" })
    ).not.toBeInTheDocument();
  },
};

export const RemoveProjectUndoPartialFailure: Story = {
  beforeEach: PARTIAL_PROJECT_UNDO.reset,
  parameters: {
    appCore: {
      apiRoutes: withRoutes(PARTIAL_PROJECT_UNDO.routes),
      enabledFlags: [ARTIFACT_BULK_ACTION_BAR_FEATURE_FLAG_KEY],
    },
  },
  play: async ({ canvasElement }) => {
    await removeSessionProjectsAndUndo(
      canvasElement,
      "Project removed from 2 sessions"
    );
    await expectSessionProjects(canvasElement, [
      null,
      listedSessionProject.name,
    ]);
    await waitFor(() =>
      expect(screen.getByText("Couldn't undo remove project")).toBeVisible()
    );
  },
};

export const OwningProjectFiled: Story = {
  parameters: {
    appCore: {
      apiRoutes: withRoutes([
        sessionProjectsRoute,
        ...sessionGridPreferenceRoutes,
        listOf(filedSessionRows),
      ]),
    },
  },
  play: async ({ canvasElement }) => {
    await showSessionColumn(canvasElement, SESSIONS_PROJECTS_COLUMN_LABEL);
    const cards = await listRendersCards(canvasElement);
    for (const id of SELECTED_SESSION_IDS) {
      const item = cards
        ? await findListCard(canvasElement, id)
        : sessionRow(canvasElement, id);
      await expect(
        await within(item).findByText(filedSessionProject.name)
      ).toBeVisible();
    }

    const focused = globalThis.document.activeElement;
    if (focused instanceof HTMLElement) {
      focused.blur();
    }
  },
};

export const GroupCollapseReconcilesSelection: Story = {
  beforeEach: () => resetBulkTagFixture(),

  parameters: {
    ...GROUP_COLLAPSE_PARAMETERS,
    storySweep: { coverageMs: 6000 },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);

    await waitFor(() => sessionRow(canvasElement, SELECTED_SESSION_IDS[0]!));
    await userEvent.click(
      await canvas.findByRole("button", { name: "Status column options" })
    );
    await userEvent.click(screen.getByRole("menuitem", { name: "Group" }));
    await selectStoryRows(canvasElement, SELECTED_SESSION_IDS);
    const activeToggle = canvas.getByRole("button", {
      name: ACTIVE_STATUS_PATTERN,
    });
    await userEvent.click(activeToggle);
    await expect(selectionStatus(canvasElement)).toHaveTextContent(
      ONE_SESSION_SELECTED
    );
    await userEvent.click(activeToggle);

    await expect(
      sessionRow(canvasElement, SELECTED_SESSION_IDS[0]!)
    ).toHaveAttribute("aria-selected", "false");
    await expect(
      sessionRow(canvasElement, SELECTED_SESSION_IDS[1]!)
    ).toHaveAttribute("aria-selected", "true");
  },
};

export const PendingFavoriteAfterSelectionChange: Story = {
  beforeEach: () => {
    favoriteWrites = [];
  },
  parameters: {
    appCore: {
      apiRoutes: withRoutes([
        {
          method: "POST",
          path: "/artifacts/*",
          respond: () => {
            const pending = deferredFavoriteWrite();
            favoriteWrites.push(pending);
            return pending.promise;
          },
        },
      ]),
    },

    storySweep: { coverageMs: 6000 },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await selectListRows(canvasElement, SELECTED_SESSION_IDS);
    await userEvent.click(
      await screen.findByRole("button", { name: FAVORITE_SESSIONS })
    );
    await waitFor(() => expect(favoriteWrites).toHaveLength(2));

    await fireEvent.click(sessionRow(canvasElement, OTHER_SESSION_ID));
    await expect(selectionStatus(canvasElement)).toHaveTextContent(
      ONE_SESSION_SELECTED
    );
    await act(async () => {
      favoriteWrites[0]!.resolve({});
      favoriteWrites[1]!.reject(new Error("fixture partial failure"));
      await Promise.allSettled(favoriteWrites.map(({ promise }) => promise));
    });
    await expect(
      await screen.findByText(PARTIAL_FAVORITE_RECEIPT)
    ).toBeInTheDocument();
    await expect(sessionRow(canvasElement, OTHER_SESSION_ID)).toHaveAttribute(
      "aria-selected",
      "true"
    );
    await expect(selectionStatus(canvasElement)).toHaveTextContent(
      ONE_SESSION_SELECTED
    );
    await expect(canvas.queryByRole("toolbar")).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: FAVORITE_SESSIONS })
    ).not.toBeInTheDocument();
    await expect(
      sessionRow(canvasElement, SELECTED_SESSION_IDS[0]!)
    ).toHaveAttribute("aria-selected", "false");
    await expect(
      sessionRow(canvasElement, SELECTED_SESSION_IDS[1]!)
    ).toHaveAttribute("aria-selected", "false");
    await expect(canvas.queryByRole("toolbar")).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: FAVORITE_SESSIONS })
    ).not.toBeInTheDocument();
  },
};

export const HoverAndKeyboardFocus: Story = {
  beforeEach: () =>
    import.meta.env.MODE === "test" ? stubContainerWidthPx(1280) : undefined,
  parameters: {
    appCore: { apiRoutes: sessionsListApiRoutes },

    storySweep: { coverageMs: 6000 },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const sessionName = sessionsListRowsFixture[0]?.name;
    const link = await canvas.findByRole("link", {
      name: sessionName,
    });
    await userEvent.hover(link);
    const settledLink = await canvas.findByRole("link", {
      name: sessionsListRowsFixture[0]?.name,
    });
    const row = settledLink.closest<HTMLElement>('[role="row"]');
    if (!row) {
      throw new Error("The Sessions grid row must own its session link");
    }
    const leadCell = settledLink.closest<HTMLElement>('[role="gridcell"]');
    if (!leadCell) {
      throw new Error("The Sessions grid lead cell must own its session link");
    }
    act(() => {
      leadCell.focus();
    });
    await userEvent.tab({ shift: true });
    await userEvent.tab();
    await expect(leadCell).toHaveFocus();
  },
};

export const Dark: Story = {
  globals: { theme: "dark" },
  play: async ({ canvasElement }) => {
    await expect(document.documentElement).toHaveClass("dark");
    await expect(
      within(canvasElement).getByRole("heading", { name: "Sessions" })
    ).toBeVisible();
    await expect(
      await within(canvasElement).findByRole("link", {
        name: sessionsListRowsFixture[0]?.name,
      })
    ).toBeVisible();
  },
};

export const Narrow: Story = {
  beforeEach: narrowStoryViewport,
  globals: { viewport: { value: "320-568" } },
  parameters: {
    appCore: { apiRoutes: sessionsListApiRoutes },
    // The built-in Small mobile size under a width-height id, so the jsdom
    // sweep measures the list at 320px and flushes this story's cleanup.
    viewport: {
      options: { ...MINIMAL_VIEWPORTS, "320-568": MINIMAL_VIEWPORTS.mobile1 },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const [firstRow] = sessionsListRowsFixture;
    if (!firstRow) {
      throw new Error("The narrow Sessions story needs one fixture row");
    }
    const firstName = await canvas.findByText(
      firstRow.name,
      {},
      {
        timeout: 10_000,
      }
    );
    const firstGridRow = firstName.closest('[role="row"]');
    if (!firstGridRow) {
      throw new Error("The narrow Sessions row must own its session name");
    }
    await expect(canvas.getAllByRole("columnheader").length).toBeGreaterThan(1);
    await expect(canvas.getByRole("grid")).toHaveClass("min-w-fit");
    // ISS-14200: every checked-visible column stays reachable below 768px;
    // IL-20 (ISS-14493) caps the pinned Name to keep a data strip in view.
    await waitFor(() => {
      expect(headerTemplateTracks(canvasElement)[1]).toBe("172px");
    });
    await expect(firstGridRow).toBeVisible();
  },
};

async function selectStoryRows(
  canvasElement: HTMLElement,
  rowIds: readonly string[]
): Promise<void> {
  for (const [index, id] of rowIds.entries()) {
    const row = await waitFor(() => sessionRow(canvasElement, id), {
      timeout: 2000,
    });
    await fireEvent.click(row, {
      ctrlKey: index > 0,
    });
  }
  await waitFor(() =>
    expect(selectionStatus(canvasElement)).toHaveTextContent(
      TWO_SESSIONS_SELECTED
    )
  );
}

function selectionStatus(canvasElement: HTMLElement): HTMLElement {
  const status = canvasElement.querySelector<HTMLElement>("output[aria-live]");
  if (!status) {
    throw new Error("Expected the sessions selection status");
  }
  return status;
}

function deferredFavoriteWrite(): DeferredFavoriteWrite {
  let resolve: (value: unknown) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<unknown>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}
