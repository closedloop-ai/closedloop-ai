import { IssueStatus } from "@repo/api/src/types/document";
import { manualReorderHandleLabel } from "@repo/app/shared/lib/manual-reorder-handle-label";
import { TABLE_FILTER_DEFAULT_LABELS } from "@repo/design-system/components/ui/filter-popover";
import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ARTIFACT_STATUS_INLINE_COLUMN_WIDTH_PX } from "../../../shared/components/artifact-status/artifact-status-layout";
import { LIST_TOOLBAR_FILTER_LABEL } from "../../../shared/components/list-toolbar-copy";
import {
  artifact,
  childArtifact,
  currentProjectArtifactListView as currentView,
  firstId,
  mountProjectArtifactList as mount,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
  secondId,
  tree,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();
const thirdId = "66666666-6666-4666-8666-666666666666";
const me = {
  id: "77777777-7777-4777-8777-777777777777",
  email: "reader@example.com",
  firstName: "Rae",
  lastName: "Reader",
  avatarUrl: null,
};
const QUICK_FILTER_LABELS = [
  TABLE_FILTER_DEFAULT_LABELS.assignToMe,
  TABLE_FILTER_DEFAULT_LABELS.hideCompletedItems,
  TABLE_FILTER_DEFAULT_LABELS.favoritesOnly,
];
const MEASURED_STATUS_WIDTH_PX = 117;

const mixedTree = {
  ...tree,
  nodes: [
    {
      root: { ...artifact(firstId, "Open issue"), status: IssueStatus.Todo },
      children: [],
    },
    {
      root: { ...artifact(secondId, "Done issue"), status: IssueStatus.Done },
      children: [],
    },
    {
      root: {
        ...artifact(thirdId, "My issue"),
        assignee: me,
        assigneeId: me.id,
      },
      children: [],
    },
  ],
};

beforeEach(() => {
  globalThis.localStorage.clear();
  resetProjectArtifactListMocks();
  mocks.currentUser = me;
  mocks.realView = true;
});

afterEach(() => vi.restoreAllMocks());

async function openFilterMenu() {
  const user = userEvent.setup();
  await user.click(
    screen.getByRole("button", { name: LIST_TOOLBAR_FILTER_LABEL })
  );
  const items = within(
    await screen.findByRole("region", { name: "Quick filters" })
  ).getAllByRole("button");
  return { items, user };
}

function menuItem(items: readonly HTMLElement[], label: string) {
  const item = items.find((candidate) =>
    candidate.textContent?.includes(label)
  );
  if (!item) {
    throw new Error(`Expected the ${label} menu item`);
  }
  return item;
}

function visibleTitles() {
  return currentView().controller.matchingArtifacts.map((row) => row.title);
}

describe("Project Detail quick filters (ISS-13096)", () => {
  it("QF-1 the filter panel's quick filters are Assigned to me, Hide completed items and My Favorites", async () => {
    mount("group=none", mixedTree);

    const { items } = await openFilterMenu();

    expect(items.map((item) => item.textContent?.trim() ?? "")).toEqual(
      QUICK_FILTER_LABELS.map((label) => expect.stringContaining(label))
    );
  });

  it("QF-2 Hide completed items starts on and hides the completed row", async () => {
    const navigation = mount("group=none", mixedTree);

    await waitFor(() =>
      expect(visibleTitles()).toEqual(["Open issue", "My issue"])
    );
    expect(
      await screen.findByRole("button", {
        name: `Remove ${TABLE_FILTER_DEFAULT_LABELS.hideCompletedItems} filter`,
      })
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        new URL(navigation.getCurrentHref(), "https://x.test").searchParams.get(
          "hideCompleted"
        )
      ).toBe("true")
    );

    const { items, user } = await openFilterMenu();
    await user.click(
      menuItem(items, TABLE_FILTER_DEFAULT_LABELS.hideCompletedItems)
    );

    await waitFor(() =>
      expect(visibleTitles()).toEqual(["Open issue", "Done issue", "My issue"])
    );
    await waitFor(() =>
      expect(
        new URL(navigation.getCurrentHref(), "https://x.test").searchParams.has(
          "hideCompleted"
        )
      ).toBe(false)
    );
  });

  it("QF-6 a reader who turns Hide completed items off keeps it off on the next visit", async () => {
    mocks.viewStateKey = "org:project-artifacts:qf-6";
    const first = mount("group=none", mixedTree);
    const remove = await screen.findByRole("button", {
      name: `Remove ${TABLE_FILTER_DEFAULT_LABELS.hideCompletedItems} filter`,
    });
    await userEvent.setup().click(remove);
    await waitFor(() =>
      expect(visibleTitles()).toEqual(["Open issue", "Done issue", "My issue"])
    );
    first.unmount();

    mount("group=none", mixedTree);

    await waitFor(() =>
      expect(visibleTitles()).toEqual(["Open issue", "Done issue", "My issue"])
    );
    expect(
      screen.queryByRole("button", {
        name: `Remove ${TABLE_FILTER_DEFAULT_LABELS.hideCompletedItems} filter`,
      })
    ).toBeNull();
  });

  it("QF-7 starting with Hide completed items on leaves the parents collapsed", async () => {
    const childId = "88888888-8888-4888-8888-888888888888";
    mount("group=none", {
      ...mixedTree,
      nodes: mixedTree.nodes.map((node) =>
        node.root.id === firstId
          ? { ...node, children: [childArtifact(childId, "Child", firstId, 1)] }
          : node
      ),
    });

    await screen.findByRole("button", {
      name: `Remove ${TABLE_FILTER_DEFAULT_LABELS.hideCompletedItems} filter`,
    });
    expect(
      screen.queryByRole("button", { name: manualReorderHandleLabel("Child") })
    ).toBeNull();

    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Expand row" }));
    expect(
      await screen.findByRole("button", {
        name: manualReorderHandleLabel("Child"),
      })
    ).toBeInTheDocument();
  });

  it("QF-3 Assigned to me keeps only the reader's rows", async () => {
    mount("group=none", mixedTree);
    const { items, user } = await openFilterMenu();

    await user.click(menuItem(items, TABLE_FILTER_DEFAULT_LABELS.assignToMe));

    await waitFor(() => expect(visibleTitles()).toEqual(["My issue"]));
  });

  it("QF-4 an applied quick filter shows in the chip row with its remove, add and clear controls", async () => {
    mount("group=none", mixedTree);

    const remove = await screen.findByRole("button", {
      name: `Remove ${TABLE_FILTER_DEFAULT_LABELS.hideCompletedItems} filter`,
    });
    const row = remove.closest("div.flex-wrap");
    if (!(row instanceof HTMLElement)) {
      throw new Error("Expected the applied-filter chip row");
    }
    expect(
      within(row).getByText(TABLE_FILTER_DEFAULT_LABELS.hideCompletedItems)
    ).toBeInTheDocument();
    expect(
      within(row).getByRole("button", {
        name: TABLE_FILTER_DEFAULT_LABELS.addFilter,
      })
    ).toBeInTheDocument();
    expect(
      within(row).getByRole("button", {
        name: TABLE_FILTER_DEFAULT_LABELS.clearAll,
      })
    ).toBeInTheDocument();

    await userEvent.setup().click(remove);

    await waitFor(() =>
      expect(
        screen.queryByRole("button", {
          name: `Remove ${TABLE_FILTER_DEFAULT_LABELS.hideCompletedItems} filter`,
        })
      ).toBeNull()
    );
    expect(visibleTitles()).toEqual(["Open issue", "Done issue", "My issue"]);
  });

  it("QF-9 applying the Default view leaves Hide completed items as the reader set it", async () => {
    mocks.viewStateKey = "org:project-artifacts:qf-9";
    const first = mount("group=none", mixedTree);
    await screen.findByRole("button", {
      name: `Remove ${TABLE_FILTER_DEFAULT_LABELS.hideCompletedItems} filter`,
    });

    act(() => currentView().controller.applySavedView("default"));

    await waitFor(() =>
      expect(visibleTitles()).toEqual(["Open issue", "My issue"])
    );
    first.unmount();
    mount("group=none", mixedTree);
    await waitFor(() =>
      expect(visibleTitles()).toEqual(["Open issue", "My issue"])
    );
  });

  it("QF-10 Clear all turns Hide completed items off", async () => {
    mount("group=none", mixedTree);

    await userEvent.setup().click(
      await screen.findByRole("button", {
        name: TABLE_FILTER_DEFAULT_LABELS.clearAll,
      })
    );

    await waitFor(() =>
      expect(visibleTitles()).toEqual(["Open issue", "Done issue", "My issue"])
    );
  });

  it("QF-11 Hide completed items keeps a completed parent while its open child shows", async () => {
    const childId = "88888888-8888-4888-8888-888888888888";
    mount("group=none", {
      ...tree,
      nodes: [
        {
          root: {
            ...artifact(firstId, "Done parent"),
            status: IssueStatus.Done,
          },
          children: [childArtifact(childId, "Open child", firstId, 1)],
        },
        {
          root: {
            ...artifact(secondId, "Done alone"),
            status: IssueStatus.Done,
          },
          children: [],
        },
      ],
    });

    expect(
      await screen.findByRole("button", {
        name: manualReorderHandleLabel("Done parent"),
      })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: manualReorderHandleLabel("Done alone"),
      })
    ).toBeNull();
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: "Expand row" }));
    expect(
      await screen.findByRole("button", {
        name: manualReorderHandleLabel("Open child"),
      })
    ).toBeInTheDocument();
  });
});

describe("Project Detail Status width (ISS-13096)", () => {
  function measureStatusContent() {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        const width =
          this.parentElement?.getAttribute("data-column-id") === "status" &&
          this.parentElement.getAttribute("role") === "gridcell"
            ? MEASURED_STATUS_WIDTH_PX
            : 0;
        return new DOMRect(0, 0, width, 20);
      }
    );
  }

  it("SW-1 Status takes the width of its widest visible content", async () => {
    measureStatusContent();
    mount("group=none", mixedTree);

    await waitFor(() =>
      expect(currentView().controller.columnLayout.columnWidths.status).toBe(
        MEASURED_STATUS_WIDTH_PX
      )
    );
    expect(
      currentView().controller.columnLayout.gridTemplateColumns
    ).not.toContain(`${ARTIFACT_STATUS_INLINE_COLUMN_WIDTH_PX}px`);
  });
});
