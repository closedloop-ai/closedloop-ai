import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { DOCUMENTS_PROTOTYPE_METRICS } from "@repo/app/artifacts/components/artifact-list-model";
import { documentKeys } from "@repo/app/documents/hooks/document-keys";
import { LIST_TOOLBAR_SEARCH_LABEL } from "@repo/app/shared/components/list-toolbar-copy";
import { SELECTION_ROW_MENU_LABELS } from "@repo/app/shared/components/selection-row-context-menu";
import { pagedListUiCellIdFromKeys } from "@repo/app/shared/hooks/use-paged-list-cells";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import type { FixtureRoute } from "@repo/app/shared/storybook/fixture-fetch";
import { GRID_TABLE_PAGINATION_BAND_TEST_ID } from "@repo/design-system/components/ui/grid-table-list-surface";
import { SESSION_REPLAY_BLOCK_SELECTOR } from "@repo/design-system/lib/vocabulary/session-replay-block";
import type { Meta, StoryObj } from "@storybook/react";
import { useIsFetching, useQueryClient } from "@tanstack/react-query";
import {
  expect,
  fireEvent,
  screen,
  userEvent,
  waitFor,
  within,
} from "storybook/test";
import DocumentsPage from "@/app/(authenticated)/[orgSlug]/documents/page";
import { rightClickRow } from "../support/row-context-menu-pointer";
import {
  type DocumentsPagedRefetchController,
  documentsListApiRoutes,
  documentsListFixture,
  documentsListRoutes,
  documentsPagedAppendingRoutes,
  documentsPagedListFixture,
  documentsPagedRefetchRoutes,
  documentsPagedScrollRoutes,
  documentsStaleRoutes,
} from "./fixtures/documents-list-fixtures";
import {
  expectMenuItems,
  openSelectedRowsMenu,
} from "./fixtures/row-menu-plays";
import { LivePage } from "./live-page";
import {
  expectActiveNavItem,
  forgetListView,
  LIVE_ORG_SLUG,
  narrowStoryViewport,
  withLiveRoute,
} from "./live-route";
import { headerTemplateTracks } from "./narrow-pinned-name";

const STATUS_DRAFT_TRIGGER = /^In progress, Drafting$/;

// No controls: these stories render fixture-driven Documents page states.
const meta = {
  title: "Surfaces/Artifacts/Documents/Documents List",
  tags: ["preview"],
  decorators: [withLiveRoute],
  beforeEach: () => forgetListView("documents-index"),
  render: () => (
    <LivePage activePath="/documents">
      <DocumentsPage />
    </LivePage>
  ),
  parameters: {
    layout: "fullscreen",
    controls: { disable: true },
    liveRoute: { path: `/${LIVE_ORG_SLUG}/documents` },
    appCore: {
      apiRoutes: documentsListApiRoutes,
      enabledFlags: [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY],
    },
  },
} satisfies Meta;

export default meta;

type Story = StoryObj<typeof meta>;

function documentsRead(respond: FixtureRoute["respond"], status?: number) {
  return {
    appCore: {
      apiRoutes: [
        { method: "GET", path: "/documents", respond, status },
        ...documentsListApiRoutes,
      ] satisfies FixtureRoute[],
    },
  };
}

async function findFirstDocument(canvasElement: HTMLElement) {
  return await within(canvasElement).findByText(
    documentsListFixture[0]?.title ?? "",
    {},
    { timeout: 10_000 }
  );
}

const GROUPS_BUTTON_NAME = /^Group/;

const COLUMN_HEADERS = [
  "Name",
  "Owner",
  "Collaborators",
  "Status",
  "Related Sessions",
  "Comments",
  "Updated",
  "Current version",
  "Tags",
];

const FIRST_PAGE_ROWS = 25;

export const Default: Story = {
  parameters: {
    appCore: { apiRoutes: documentsListRoutes() },
    storySweep: { timeoutMs: 10_000 },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(await findFirstDocument(canvasElement)).toBeVisible();
    for (const name of COLUMN_HEADERS) {
      await expect(
        canvas.getByRole("columnheader", { name })
      ).toBeInTheDocument();
    }
    await expect(
      canvas.queryByRole("columnheader", { name: "Type" })
    ).toBeNull();

    await expect(
      canvas.queryByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
    ).toBeNull();
    await expectFiveCardTrack(canvasElement);
    await expectActiveNavItem(canvasElement, "Documents");
    await expect(
      canvas.getByRole("button", { name: "Add document" })
    ).toBeVisible();
  },
};

export const Loading: Story = {
  parameters: documentsRead(() => new Promise(() => undefined)),
};

export const Empty: Story = {
  parameters: { appCore: { apiRoutes: documentsListRoutes([]) } },
};

export const ErrorState: Story = {
  name: "Error",
  parameters: documentsRead(() => null, 500),
};

const staleReads = documentsStaleRoutes();

export const Stale: Story = {
  beforeEach: () => {
    staleReads.reset();
  },
  render: () => <RefetchableDocumentsPage />,
  parameters: { appCore: { apiRoutes: staleReads.routes } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await findFirstDocument(canvasElement);
    staleReads.failReads();
    await userEvent.click(
      canvas.getByRole("button", { name: "Refetch loaded documents" })
    );
    await expect(
      await canvas.findByText(
        "Showing your last loaded documents",
        {},
        { timeout: 10_000 }
      )
    ).toBeVisible();
    await expect(
      canvas.getByRole("button", { name: "Try again" })
    ).toBeEnabled();
    await expect(
      canvas.getByText(documentsListFixture[0]?.title ?? "")
    ).toBeVisible();
  },
};

/**
 * A right-click on a document row opens its row menu (ISS-14491): the row's
 * links, Move to Project and Delete. A document is not an Issue, so it offers
 * no Mark complete.
 */
export const RowMenu: Story = {
  parameters: { appCore: { apiRoutes: documentsListRoutes() } },
  play: async ({ canvasElement }) => {
    const row = (await findFirstDocument(canvasElement)).closest<HTMLElement>(
      "[data-grid-row]"
    );
    if (!row) {
      throw new Error("Expected the document's grid row");
    }
    await rightClickRow(row);
    for (const name of [
      "Open detail",
      "Copy link",
      "Move to Project",
      "Delete",
    ]) {
      await expect(await screen.findByRole("menuitem", { name })).toBeVisible();
    }
    await expect(
      screen.queryByRole("menuitem", { name: "Mark complete" })
    ).toBeNull();
  },
};

/**
 * Two documents are selected, and a right-click on one opens the menu for the
 * selection (ISS-14491): Copy links and Delete, with no Mark complete.
 */
export const RowsSelected: Story = {
  parameters: { appCore: { apiRoutes: documentsListRoutes() } },
  play: async ({ canvasElement }) => {
    const menu = await openSelectedRowsMenu(
      canvasElement,
      documentsListFixture.slice(0, 2).map((document) => document.title)
    );
    await expectMenuItems(menu, [
      SELECTION_ROW_MENU_LABELS.copyLinks,
      SELECTION_ROW_MENU_LABELS.delete,
    ]);
    await expect(
      within(menu).queryByRole("menuitem", {
        name: SELECTION_ROW_MENU_LABELS.markComplete,
      })
    ).toBeNull();
  },
};

export const InfiniteScroll: Story = {
  parameters: {
    appCore: { apiRoutes: documentsPagedScrollRoutes() },

    storySweep: { timeoutMs: 14_000 },
  },
  play: async ({ canvasElement }) => {
    await findPagedFirstDocument(canvasElement);
    const canvas = within(canvasElement);

    const nextPageTitle = documentsPagedListFixture[FIRST_PAGE_ROWS]?.title;
    if (!nextPageTitle) {
      throw new Error("The infinite scroll story needs a second page");
    }
    await expect(
      canvas.getByText(
        documentsPagedListFixture[FIRST_PAGE_ROWS - 1]?.title ?? ""
      )
    ).toBeInTheDocument();
    await expect(canvas.queryByText(nextPageTitle)).toBeNull();
    await expect(
      canvas.queryByTestId(GRID_TABLE_PAGINATION_BAND_TEST_ID)
    ).toBeNull();
    scrollPagedResultsToEnd(canvasElement);
    await expect(
      await canvas.findByText(nextPageTitle, {}, { timeout: 10_000 })
    ).toBeInTheDocument();
  },
};

export const PagedAppending: Story = {
  parameters: { appCore: { apiRoutes: documentsPagedAppendingRoutes() } },
  play: async ({ canvasElement }) => {
    await findPagedFirstDocument(canvasElement);
    await scrollPagedDocumentsNearEnd(canvasElement);
  },
};

const flatPagedRefetch = documentsPagedRefetchRoutes();

export const PagedRefetch: Story = {
  render: () => <RefetchableDocumentsPage />,
  parameters: {
    appCore: { apiRoutes: flatPagedRefetch.routes },

    storySweep: { coverageMs: 7000 },
  },
  play: async ({ canvasElement }) => {
    await findPagedFirstDocument(canvasElement);
    await triggerPagedRefetch(canvasElement, flatPagedRefetch, null);
  },
};

export const Board: Story = {
  parameters: { appCore: { apiRoutes: documentsListRoutes() } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await findFirstDocument(canvasElement);

    const [boardView] = canvas.getAllByRole("radio", { name: "Board view" });
    if (boardView) {
      await userEvent.click(boardView);
    }
    await expect(await findFirstDocument(canvasElement)).toBeVisible();
    await expect(canvas.queryByRole("columnheader")).toBeNull();
  },
};

export const GroupedByStatus: Story = {
  parameters: { appCore: { apiRoutes: documentsListRoutes() } },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await findFirstDocument(canvasElement);
    await selectStatusGrouping(canvasElement);

    await expect(await canvas.findByText("Canceled")).toBeVisible();
  },
};

export const PagedGroupedAppending: Story = {
  beforeEach: installPortableGroupedIntersectionObserver,
  parameters: {
    appCore: { apiRoutes: documentsPagedAppendingRoutes() },

    storySweep: { timeoutMs: 9000 },
  },
  play: async ({ canvasElement }) => {
    await findPagedFirstDocument(canvasElement);
    await selectStatusGrouping(canvasElement);
    const activeId = pagedListUiCellIdFromKeys(ARTIFACT_STATUS_ROOT.InProgress);
    const idleId = pagedListUiCellIdFromKeys(ARTIFACT_STATUS_ROOT.Done);
    const active = await waitFor(() => {
      const cell = canvasElement.querySelector<HTMLElement>(
        `[data-grid-cell-id='${activeId}']`
      );
      expect(cell).not.toBeNull();
      return cell;
    });
    if (!active) {
      throw new Error("The grouped Documents story needs its active cell");
    }
    await expect(
      await within(active).findByText(documentsPagedListFixture[0]?.title ?? "")
    ).toBeVisible();
    const results = await scrollPagedDocumentsNearEnd(canvasElement, active);
    const idle = results.querySelector<HTMLElement>(
      `[data-grid-cell-id='${idleId}']`
    );
    await expect(idle).not.toBeNull();
    await expect(
      active?.querySelectorAll("[data-paged-list-loading-row]")
    ).toHaveLength(6);
    const idleLoadingRow = idle?.querySelector("[data-paged-list-loading-row]");
    await expect(idleLoadingRow).toBeNull();
  },
};

const groupedPagedRefetch = documentsPagedRefetchRoutes();

export const PagedGroupedRefetch: Story = {
  beforeEach: installPortableGroupedIntersectionObserver,
  render: () => <RefetchableDocumentsPage />,
  parameters: {
    appCore: { apiRoutes: groupedPagedRefetch.routes },

    storySweep: { timeoutMs: 12_000 },
  },
  play: async ({ canvasElement }) => {
    await findPagedFirstDocument(canvasElement);
    await selectStatusGrouping(canvasElement);
    const activeId = pagedListUiCellIdFromKeys(ARTIFACT_STATUS_ROOT.InProgress);
    const active = await waitFor(() => {
      const cell = canvasElement.querySelector<HTMLElement>(
        `[data-grid-cell-id='${activeId}']`
      );
      expect(cell).not.toBeNull();
      return cell;
    });
    if (!active) {
      throw new Error("The grouped refetch story needs its active cell");
    }
    await expect(
      await within(active).findByText(documentsPagedListFixture[0]?.title ?? "")
    ).toBeVisible();
    await triggerPagedRefetch(
      canvasElement,
      groupedPagedRefetch,
      ARTIFACT_STATUS_ROOT.InProgress
    );
  },
};

export const CreateDocument: Story = {
  parameters: {
    appCore: {
      apiRoutes: documentsListRoutes(),
      enabledFlags: [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await findFirstDocument(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: "Add document" }));
    const body = within(canvasElement.ownerDocument.body);
    await expect(
      await body.findByRole("dialog", { name: "Create document" })
    ).toBeVisible();
    await expect(
      body.getByRole("button", { name: STATUS_DRAFT_TRIGGER })
    ).toHaveTextContent("Draft");
  },
};

export const Dark: Story = { globals: { theme: "dark" } };

export const Narrow: Story = {
  beforeEach: narrowStoryViewport,
  globals: { viewport: { value: "390-844" } },
  parameters: {
    appCore: {
      apiRoutes: documentsListRoutes(),
      enabledFlags: [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY],
    },
    viewport: {
      options: {
        "390-844": {
          name: "Documents phone",
          styles: { width: "390px", height: "844px" },
        },
      },
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      await canvas.findByRole(
        "columnheader",
        { name: "Name" },
        { timeout: 10_000 }
      )
    ).toBeVisible();
    await expect(canvas.getAllByRole("columnheader").length).toBeGreaterThan(1);
    await expect(
      canvas.getByRole("columnheader", { name: "Status" })
    ).toBeVisible();
    // ISS-14493 IL-20 keeps the calculated Name track within the phone cap.
    await waitFor(() => {
      expect(headerTemplateTracks(canvasElement)[1]).toMatch(CAPPED_NAME_TRACK);
    });

    await expectFiveCardTrack(canvasElement);
  },
};

const CAPPED_NAME_TRACK = /^minmax\(min\(calc\(.+\), 242px\), 242px\)$/;

async function findPagedFirstDocument(canvasElement: HTMLElement) {
  const title = documentsPagedListFixture[0]?.title;
  const lastTitle = documentsPagedListFixture.at(-1)?.title;
  if (!(title && lastTitle)) {
    throw new Error("The paged Documents story needs its fixture rows");
  }
  const canvas = within(canvasElement);
  await expect(
    await canvas.findByText(title, {}, { timeout: 10_000 })
  ).toBeVisible();
  await expect(canvas.queryByText(lastTitle)).toBeNull();
}

async function selectStatusGrouping(canvasElement: HTMLElement) {
  const canvas = within(canvasElement);
  await userEvent.click(
    canvas.getByRole("button", { name: GROUPS_BUTTON_NAME })
  );
  await userEvent.click(
    await screen.findByRole("combobox", {
      name: "Primary grouping field",
      hidden: true,
    })
  );
  await userEvent.click(
    await screen.findByRole("option", { name: "Status", hidden: true })
  );
  await userEvent.keyboard("{Escape}");
}

function scrollPagedResultsToEnd(
  canvasElement: HTMLElement,
  targetCell?: HTMLElement
): HTMLElement {
  const results = canvasElement.querySelector<HTMLElement>(
    "[data-artifact-list-results]"
  );
  if (!results) {
    throw new Error("The paged Documents story needs its results scroller");
  }
  if (import.meta.env.MODE === "test" && results.clientHeight === 0) {
    Object.defineProperties(results, {
      clientHeight: { configurable: true, value: 600 },
      scrollHeight: { configurable: true, value: 1600 },
    });
  }
  if (
    results.clientHeight <= 0 ||
    results.scrollHeight <= results.clientHeight
  ) {
    throw new Error(
      "The paged Documents story needs a scrollable results viewport"
    );
  }
  const targetEnd = targetCell ? bandEnd(targetCell) : null;
  if (targetEnd) {
    targetEnd.scrollIntoView({ block: "end" });
  } else {
    results.scrollTop = results.scrollHeight;
  }
  fireEvent.scroll(results);
  return results;
}

async function scrollPagedDocumentsNearEnd(
  canvasElement: HTMLElement,
  targetCell?: HTMLElement
): Promise<HTMLElement> {
  const results = scrollPagedResultsToEnd(canvasElement, targetCell);
  await waitFor(() =>
    expect(
      results.querySelectorAll("[data-paged-list-loading-row]")
    ).toHaveLength(6)
  );
  await expect(
    within(canvasElement).getByText("Loading documents…")
  ).toBeVisible();
  return results;
}

async function triggerPagedRefetch(
  canvasElement: HTMLElement,
  controller: DocumentsPagedRefetchController,
  groupKey: string | null
) {
  const loadingScope =
    groupKey === null
      ? canvasElement
      : canvasElement.querySelector<HTMLElement>(
          `[data-grid-cell-id='${pagedListUiCellIdFromKeys(groupKey)}']`
        );
  if (!loadingScope) {
    throw new Error("The refetch story needs its retained-row scope");
  }
  const refetchStarted = controller.holdNextFirstPage(groupKey);
  await userEvent.click(
    within(canvasElement).getByRole("button", {
      name: "Refetch loaded documents",
    })
  );
  await refetchStarted;
  const canvas = within(canvasElement);
  await waitFor(() =>
    expect(
      canvasElement.querySelector('[data-story-documents-fetching="true"]')
    ).not.toBeNull()
  );
  await expect(
    canvas.getByText(documentsPagedListFixture[0]?.title ?? "")
  ).toBeVisible();
  const loadingRow = loadingScope.querySelector(
    "[data-paged-list-loading-row]"
  );
  await expect(loadingRow).toBeNull();
  await expect(
    within(loadingScope).queryByText("Loading documents…")
  ).toBeNull();
}

function RefetchableDocumentsPage() {
  const queryClient = useQueryClient();
  const documentFetches = useIsFetching({ queryKey: documentKeys.lists() });
  return (
    <LivePage activePath="/documents">
      <span
        aria-hidden="true"
        data-story-documents-fetching={documentFetches > 0 ? "true" : "false"}
      />
      <button
        aria-label="Refetch loaded documents"
        className="sr-only"
        onClick={() => {
          queryClient.refetchQueries({ type: "active" }).catch(() => undefined);
        }}
        type="button"
      />
      <DocumentsPage />
    </LivePage>
  );
}

function installPortableGroupedIntersectionObserver(): () => void {
  if (
    import.meta.env.MODE !== "test" ||
    typeof globalThis.IntersectionObserver === "function"
  ) {
    return () => undefined;
  }

  const intersectionObserverDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "IntersectionObserver"
  );
  const scrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(
    globalThis.Element.prototype,
    "scrollIntoView"
  );
  const observers = new Set<StoryIntersectionObserver>();

  class StoryIntersectionObserver implements IntersectionObserver {
    readonly root = null;
    readonly rootMargin = "0px";
    readonly thresholds = [0];
    private readonly callback: IntersectionObserverCallback;
    private readonly targets = new Set<Element>();

    constructor(callback: IntersectionObserverCallback) {
      this.callback = callback;
      observers.add(this);
    }

    disconnect(): void {
      this.targets.clear();
      observers.delete(this);
    }

    observe(target: Element): void {
      this.targets.add(target);
      if (target.hasAttribute("data-grid-group-header")) {
        globalThis.queueMicrotask(() => this.intersect(target));
      }
    }

    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }

    unobserve(target: Element): void {
      this.targets.delete(target);
    }

    intersect(target: Element): void {
      if (!this.targets.has(target)) {
        return;
      }
      const bounds = target.getBoundingClientRect();
      this.callback(
        [
          {
            boundingClientRect: bounds,
            intersectionRatio: 1,
            intersectionRect: bounds,
            isIntersecting: true,
            rootBounds: null,
            target,
            time: 0,
          },
        ],
        this
      );
    }
  }

  Object.defineProperty(globalThis, "IntersectionObserver", {
    configurable: true,
    value: StoryIntersectionObserver,
  });
  Object.defineProperty(globalThis.Element.prototype, "scrollIntoView", {
    configurable: true,
    value(this: Element) {
      for (const observer of observers) {
        observer.intersect(this);
      }
    },
  });

  return () => {
    for (const observer of observers) {
      observer.disconnect();
    }
    if (intersectionObserverDescriptor) {
      Object.defineProperty(
        globalThis,
        "IntersectionObserver",
        intersectionObserverDescriptor
      );
    } else {
      Reflect.deleteProperty(globalThis, "IntersectionObserver");
    }
    if (scrollIntoViewDescriptor) {
      Object.defineProperty(
        globalThis.Element.prototype,
        "scrollIntoView",
        scrollIntoViewDescriptor
      );
    } else {
      Reflect.deleteProperty(globalThis.Element.prototype, "scrollIntoView");
    }
  };
}

async function expectFiveCardTrack(canvasElement: HTMLElement): Promise<void> {
  const cards = Array.from(
    canvasElement.querySelectorAll('[data-slot="card"]')
  );
  await expect(cards).toHaveLength(DOCUMENTS_PROTOTYPE_METRICS.length);
  const track = cards[0]?.parentElement;
  await expect(cards.every((card) => card.parentElement === track)).toBe(true);
  await expect(track?.classList.contains("flex")).toBe(true);
  await expect(track?.classList.contains("overflow-x-auto")).toBe(true);
  await expect(
    cards.every(
      (card) =>
        card.classList.contains("shrink-0") &&
        card.classList.contains("basis-[calc(100%_-_2.5rem)]") &&
        card.classList.contains("md:flex-1") &&
        card.classList.contains("md:basis-auto")
    )
  ).toBe(true);
}

function bandEnd(cell: Element): Element | null {
  const last = cell.lastElementChild;
  return last?.matches(SESSION_REPLAY_BLOCK_SELECTOR)
    ? last.lastElementChild
    : last;
}
