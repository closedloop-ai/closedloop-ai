import { issueCreationRoutes } from "@repo/app/issues/components/issue-creation/issue-creation-story-fixtures";
import {
  MY_TASKS_REMEMBERED_VIEW,
  MY_TASKS_REMEMBERED_VIEW_KEY,
} from "@repo/app/my-tasks/lib/my-tasks-remembered-view";
import { SELECTION_ROW_MENU_LABELS } from "@repo/app/shared/components/selection-row-context-menu";
import { useTableViewStorageKey } from "@repo/app/shared/hooks/use-table-view-storage-key";
import { ownRecordKey } from "@repo/app/shared/remembered-view/remembered-view-record-key";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import type { Decorator, Meta, StoryObj } from "@storybook/react";
import { type ReactNode, useEffect, useRef } from "react";
import { expect, userEvent, waitFor, within } from "storybook/test";
import MyTasksPage from "@/app/(authenticated)/[orgSlug]/my-artifacts/page";
import { rightClickRow } from "../support/row-context-menu-pointer";
import {
  documentListPage,
  myTasksApiRoutes,
} from "./fixtures/my-tasks-fixtures";
import {
  expectMenuItems,
  openSelectedRowsMenu,
  selectRowsByCheckbox,
} from "./fixtures/row-menu-plays";
import { LivePage } from "./live-page";

function withRoutes(overrides: FixtureRoute[]): FixtureRoute[] {
  return [...overrides, ...myTasksApiRoutes];
}

const documentsFailed: FixtureRoute = {
  method: "GET",
  path: "/documents",
  respond: () => null,
  status: 500,
};

const documentsPending: FixtureRoute = {
  method: "GET",
  path: "/documents",
  respond: () => new Promise(() => undefined),
};

const noDocuments: FixtureRoute = {
  method: "GET",
  path: "/documents",
  respond: () => documentListPage([]),
};

const cardView: Decorator = (Story) => (
  <CardViewRecord>
    <Story />
  </CardViewRecord>
);

const meta = {
  title: "Surfaces/Labs/My Tasks",
  tags: ["preview"],
  render: () => (
    <LivePage activePath="/my-artifacts">
      <MyTasksPage />
    </LivePage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    appCore: { apiRoutes: myTasksApiRoutes },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole("heading", { level: 1 })
    ).toBeInTheDocument();
    const table = await canvas.findByRole("table");
    await expect(table).toBeVisible();
    await waitFor(() =>
      expect(table.querySelectorAll("[data-grid-row]")).toHaveLength(7)
    );
    await expect(
      await canvas.findByText("Showing 1-7 of 7 top-level artifacts")
    ).toBeVisible();
    await expect(
      await canvas.findByRole("link", { name: "My Tasks" })
    ).toHaveAttribute("data-active", "true");
  },
};

const ROW_EXPANDER =
  '[role="table"] [role="cell"] button[aria-expanded="false"]:not([aria-haspopup])';

export const Loading: Story = {
  parameters: {
    appCore: { apiRoutes: withRoutes([documentsPending]) },
  },
};

export const Empty: Story = {
  parameters: {
    appCore: {
      apiRoutes: withRoutes([noDocuments, ...issueCreationRoutes()]),
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByText("Your queue is clear", {}, { timeout: 10_000 })
    ).toBeVisible();
    await userEvent.click(canvas.getByRole("button", { name: "Create Issue" }));
    const dialog = await within(canvasElement.ownerDocument.body).findByRole(
      "dialog",
      { name: "Create issue" }
    );
    await expect(dialog).toBeVisible();
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Close creator" })
    );
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    await expect(canvas.getByText("Your queue is clear")).toBeVisible();
  },
};

export const LoadFailed: Story = {
  parameters: {
    appCore: { apiRoutes: withRoutes([documentsFailed]) },
  },
};

/**
 * A right-click on an assigned Issue opens its row menu (ISS-14491): Mark
 * complete and Add sub-issue, the row's links, Move to Project and Delete.
 */
export const RowMenu: Story = {
  play: async ({ canvasElement }) => {
    const title = await within(canvasElement).findByText(
      "Agent leaderboard: show cost per merged PR",
      {},
      { timeout: 10_000 }
    );
    const row = title.closest<HTMLElement>("[data-grid-row]");
    if (!row) {
      throw new Error("Expected the Issue's grid row");
    }
    await rightClickRow(row);
    const body = within(canvasElement.ownerDocument.body);
    for (const name of ROW_MENU_ITEMS) {
      await expect(await body.findByRole("menuitem", { name })).toBeVisible();
    }
  },
};

/**
 * Two assigned open Issues are selected, and a right-click on one opens the
 * menu for the selection (ISS-14491): Mark complete, Copy links and Delete.
 */
export const RowsSelected: Story = {
  play: async ({ canvasElement }) => {
    const menu = await openSelectedRowsMenu(
      canvasElement,
      [
        "Agent leaderboard: show cost per merged PR",
        "Dashboard KPI tiles show stale totals after sync",
      ],
      selectRowsByCheckbox
    );
    await expectMenuItems(menu, [
      SELECTION_ROW_MENU_LABELS.markComplete,
      SELECTION_ROW_MENU_LABELS.copyLinks,
      SELECTION_ROW_MENU_LABELS.delete,
    ]);
  },
};

const ROW_MENU_ITEMS = [
  "Mark complete",
  "Add sub-issue",
  "Open detail",
  "Copy link",
  "Move to Project",
  "Delete",
];

export const Expanded: Story = {
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(canvasElement.querySelector(ROW_EXPANDER)).not.toBeNull()
    );

    for (let pass = 0; pass < 3; pass += 1) {
      for (const toggle of canvasElement.querySelectorAll<HTMLElement>(
        ROW_EXPANDER
      )) {
        await userEvent.click(toggle);
      }
    }
  },
};

export const Cards: Story = {
  decorators: [cardView],
};

export const CardsLoading: Story = {
  decorators: [cardView],
  parameters: {
    appCore: { apiRoutes: withRoutes([documentsPending]) },
  },
};

export const CardsEmpty: Story = {
  decorators: [cardView],
  parameters: { appCore: { apiRoutes: withRoutes([noDocuments]) } },
};

export const CardsError: Story = {
  decorators: [cardView],
  parameters: {
    appCore: { apiRoutes: withRoutes([documentsFailed]) },
  },
};

function CardViewRecord({ children }: { children: ReactNode }) {
  const { storageKey } = useTableViewStorageKey({
    keyPrefix: MY_TASKS_REMEMBERED_VIEW.keyPrefix,
    persistKey: MY_TASKS_REMEMBERED_VIEW_KEY,
  });
  const recordKey = storageKey ? ownRecordKey(storageKey) : null;
  const seeded = useRef<string | null>(null);
  if (recordKey && seeded.current !== recordKey) {
    seeded.current = recordKey;
    try {
      localStorage.setItem(recordKey, JSON.stringify({ viewMode: "card" }));
    } catch {}
  }
  useEffect(
    () => () => {
      try {
        if (recordKey) {
          localStorage.removeItem(recordKey);
        }
      } catch {}
    },
    [recordKey]
  );
  return children;
}
