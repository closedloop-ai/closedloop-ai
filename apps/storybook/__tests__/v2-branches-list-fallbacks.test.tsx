import { BranchStatus } from "@repo/api/src/types/branch";
import { APPROVED_BRANCH_COLUMN_SPECS } from "@repo/app/branches/components/approved-branches-grid-adapter";
import {
  BRANCH_NAME_COLUMN_ID,
  branchColumnLabel,
} from "@repo/app/branches/lib/branch-column-view-model";
import { BRANCHES_HEADLINE_CARD_LABEL } from "@repo/app/branches/lib/branches-summary-card-ids";
import { LIST_TOOLBAR_FILTER_LABEL } from "@repo/app/shared/components/list-toolbar-copy";
import { PRODUCT_GRID_FAVORITE_COLUMN_LABEL } from "@repo/app/shared/lib/product-grid-favorites";
import { getByRoleInOwnParent } from "@repo/app/shared/storybook/scoped-role-query";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { GRID_TABLE_PAGINATION_BAND_TEST_ID } from "@repo/design-system/components/ui/grid-table-list-surface";
import { composeStory } from "@storybook/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { branchesListRowsFixture } from "../stories/surfaces-v2/fixtures/branches-list-fixtures";
import {
  deselectListRow,
  expectListRowTagMembership,
  failNextBulkTagWrite,
  selectListRows,
} from "../stories/surfaces-v2/fixtures/bulk-tag-fixtures";
import meta, {
  Default,
  Narrow,
  PreviewAdapterNarrow,
  RemoveTagPartialFailure,
  SummaryUnavailable,
  WithActiveFilters,
} from "../stories/surfaces-v2/v2-branches-list.stories";
import {
  removeRemoveTagFailure,
  wireRemoveTagPartialFailure,
} from "./fixtures/v2-branches-list-remove-tag-harness";

vi.mock(
  "@repo/app/shared/storybook/scoped-role-query",
  async (importOriginal) => ({
    ...(await importOriginal<object>()),
    getByRoleInOwnParent: vi.fn(),
  })
);
vi.mock("@repo/app/test/mocks/container-width", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  stubContainerWidthPx: vi.fn(),
}));
vi.mock(
  "../stories/surfaces-v2/fixtures/bulk-tag-fixtures",
  async (importOriginal) => {
    const { withBulkTagSpies } = await import(
      "./fixtures/v2-branches-list-bulk-tag-spies"
    );
    return withBulkTagSpies(await importOriginal<object>());
  }
);

const actualScopedRoleQuery = await vi.importActual<{
  getByRoleInOwnParent: typeof getByRoleInOwnParent;
}>("@repo/app/shared/storybook/scoped-role-query");

const CASE_TIMEOUT_MS = 20_000;
const FIXTURE_ROW_MESSAGE = "The narrow Branches story needs one fixture row";
const NO_ELEMENT_WITH_TEXT = /Unable to find an element with the text/;
const NOT_IN_DOCUMENT = /not\.toBeInTheDocument/;
const NAV_NOT_ACTIVE = /expected false to be true/;
const SCROLL_BAND_TEST_ID = "branches-scroll-container";

const originalRows = [...branchesListRowsFixture];
const [firstRow, secondRow] = originalRows;
const mergedRows = originalRows.filter(
  (row) => row.status === BranchStatus.Merged
);
const notMergedRows = originalRows.filter(
  (row) => row.status !== BranchStatus.Merged
);
const mergedName = mergedRows[0]?.branchName ?? "";
const notMergedName = notMergedRows[0]?.branchName ?? "";

function setRows(rows: typeof originalRows) {
  branchesListRowsFixture.splice(0, branchesListRowsFixture.length, ...rows);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getByRoleInOwnParent).mockImplementation(
    actualScopedRoleQuery.getByRoleInOwnParent
  );
});

afterEach(() => {
  vi.unstubAllEnvs();
  setRows(originalRows);
  removeMounted();
  removeRemoveTagFailure();
});

const mounted: HTMLElement[] = [];

function track(node: HTMLElement): HTMLElement {
  document.body.append(node);
  mounted.push(node);
  return node;
}

function removeMounted() {
  for (const node of mounted.splice(0)) {
    node.remove();
  }
}

function el(
  tag: string,
  attributes: Record<string, string> = {},
  text?: string
): HTMLElement {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    element.setAttribute(name, value);
  }
  if (text !== undefined) {
    element.textContent = text;
  }
  return element;
}

function mountCanvas(...children: HTMLElement[]): HTMLElement {
  const canvas = el("div");
  canvas.append(...children);
  return track(canvas);
}

function defaultCanvas(navActive: boolean): HTMLElement {
  const columns = [
    { id: "favorite", label: PRODUCT_GRID_FAVORITE_COLUMN_LABEL },
    {
      id: BRANCH_NAME_COLUMN_ID,
      label: branchColumnLabel(BRANCH_NAME_COLUMN_ID),
    },
    ...APPROVED_BRANCH_COLUMN_SPECS,
  ];
  const headerRow = el("div", { role: "row" });
  headerRow.append(
    ...columns.map((column) =>
      el(
        "div",
        { "data-column-id": column.id, role: "columnheader" },
        column.label
      )
    )
  );
  const footer = el("div");
  footer.append(
    el("div", {
      class: "flex-1 overflow-auto",
      "data-testid": SCROLL_BAND_TEST_ID,
    }),
    el("div", { "data-testid": GRID_TABLE_PAGINATION_BAND_TEST_ID })
  );
  const nav = el("nav");
  nav.append(
    el("a", { "data-active": String(navActive), href: "#branches" }, "Branches")
  );
  return mountCanvas(
    headerRow,
    el("span", {}, firstRow?.branchName ?? ""),
    nav,
    footer
  );
}

function playOf(story: Parameters<typeof composeStory>[0]) {
  return composeStory(story, meta).play;
}

describe("Branches list Default play fallbacks", () => {
  it("passes against a canvas with the approved columns, an active nav link and a bounded footer", async () => {
    await expect(
      playOf(Default)?.({ canvasElement: defaultCanvas(true) })
    ).resolves.toBeUndefined();
  });

  it("reads the headers from the canvas when the lead header has no parent", async () => {
    vi.mocked(getByRoleInOwnParent).mockImplementation(
      (container, role, name) =>
        role === "columnheader"
          ? el("div")
          : actualScopedRoleQuery.getByRoleInOwnParent(container, role, name)
    );
    track(el("div", { role: "columnheader" }, "Stray"));
    await expect(
      playOf(Default)?.({ canvasElement: defaultCanvas(true) })
    ).resolves.toBeUndefined();
  });

  it("checks the active nav link in the canvas when the nav link has no parent", async () => {
    vi.mocked(getByRoleInOwnParent).mockImplementation(
      (container, role, name) =>
        role === "link"
          ? el("a")
          : actualScopedRoleQuery.getByRoleInOwnParent(container, role, name)
    );
    await expect(
      playOf(Default)?.({ canvasElement: defaultCanvas(true) })
    ).resolves.toBeUndefined();

    removeMounted();
    track(el("a", { "data-active": "true", href: "#stray" }, "Branches"));
    await expect(
      playOf(Default)?.({ canvasElement: defaultCanvas(false) })
    ).rejects.toThrow(NAV_NOT_ACTIVE);
  });

  it("fails when the fixture has no branch row", async () => {
    setRows([]);
    await expect(
      playOf(Default)?.({ canvasElement: defaultCanvas(true) })
    ).rejects.toThrow(FIXTURE_ROW_MESSAGE);
  });
});

describe("Branches list Narrow and SummaryUnavailable without fixture rows", () => {
  it("Narrow fails when the fixture has no branch row", async () => {
    setRows([]);
    await expect(
      playOf(Narrow)?.({ canvasElement: mountCanvas() })
    ).rejects.toThrow(FIXTURE_ROW_MESSAGE);
  });

  it("SummaryUnavailable looks up the empty string, which any text-less element satisfies", async () => {
    setRows([]);
    await expect(
      playOf(SummaryUnavailable)?.({
        canvasElement: mountCanvas(el("div"), el("span", {}, "Unavailable")),
      })
    ).resolves.toBeUndefined();
  });

  it("SummaryUnavailable fails when no element is text-less, proving the lookup runs", async () => {
    setRows([]);
    const canvasElement = mountCanvas(el("span", {}, "Unavailable"));
    canvasElement.prepend(document.createTextNode("Branches"));
    await expect(
      playOf(SummaryUnavailable)?.({ canvasElement })
    ).rejects.toThrow(NO_ELEMENT_WITH_TEXT);
  });
});

function filtersCanvas(rowNames: string[], textlessChild: boolean) {
  const filter = el("button", {
    "aria-label": LIST_TOOLBAR_FILTER_LABEL,
    type: "button",
  });
  filter.append(
    document.createTextNode(LIST_TOOLBAR_FILTER_LABEL),
    el("span", {}, "1")
  );
  filter.addEventListener("click", () => {
    const status = el("div", { role: "menuitem" }, "Status");
    status.addEventListener("click", () => {
      const merged = el("div", { role: "menuitem" }, "Merged");
      merged.append(el("input", { checked: "", type: "checkbox" }));
      track(merged);
    });
    track(status);
  });
  const mergedCount = branchesListRowsFixture.filter(
    (row) => row.status === BranchStatus.Merged
  ).length;
  const card = el("div", { "data-slot": "card" }, String(mergedCount));
  card.append(
    el(
      "span",
      { "data-slot": "card-description" },
      BRANCHES_HEADLINE_CARD_LABEL
    )
  );
  const canvas = mountCanvas(
    ...rowNames.map((name) => el("span", {}, name)),
    filter,
    el("button", { type: "button" }, "Clear filters"),
    card,
    ...(textlessChild ? [el("div")] : [])
  );
  canvas.prepend(document.createTextNode("Branches"));
  return canvas;
}

describe("Branches list WithActiveFilters row lookups", () => {
  it("finds the merged row and checks the not-merged row is absent", async () => {
    await expect(
      playOf(WithActiveFilters)?.({
        canvasElement: filtersCanvas([mergedName], false),
      })
    ).resolves.toBeUndefined();
    await expect(
      playOf(WithActiveFilters)?.({
        canvasElement: filtersCanvas([mergedName, notMergedName], false),
      })
    ).rejects.toThrow(NOT_IN_DOCUMENT);
  });

  it("looks up the empty string when no row is merged", async () => {
    setRows(notMergedRows);
    await expect(
      playOf(WithActiveFilters)?.({
        canvasElement: filtersCanvas([], true),
      })
    ).resolves.toBeUndefined();
    removeMounted();
    await expect(
      playOf(WithActiveFilters)?.({
        canvasElement: filtersCanvas([], false),
      })
    ).rejects.toThrow(NO_ELEMENT_WITH_TEXT);
  });

  it("looks up the empty string for the absence check when every row is merged", async () => {
    setRows(mergedRows);
    await expect(
      playOf(WithActiveFilters)?.({
        canvasElement: filtersCanvas([mergedName], false),
      })
    ).resolves.toBeUndefined();

    removeMounted();
    await expect(
      playOf(WithActiveFilters)?.({
        canvasElement: filtersCanvas([mergedName], true),
      })
    ).rejects.toThrow(NOT_IN_DOCUMENT);
  });
});

describe("Branches list PreviewAdapterNarrow container width", () => {
  function setup() {
    const hook = PreviewAdapterNarrow.beforeEach;
    if (typeof hook !== "function") {
      throw new Error("Expected a single beforeEach hook");
    }
    return hook;
  }

  it("stubs a 390px container in test mode and restores it on cleanup", async () => {
    const restoreWidth = vi.fn();
    vi.mocked(stubContainerWidthPx).mockReturnValue(restoreWidth);
    const cleanup = await setup()({} as never);
    expect(stubContainerWidthPx).toHaveBeenCalledWith(390);
    expect(cleanup).toBeTypeOf("function");
    if (typeof cleanup === "function") {
      cleanup();
    }
    expect(restoreWidth).toHaveBeenCalledTimes(1);
  });

  it("leaves the container width alone outside test mode", async () => {
    vi.stubEnv("MODE", "development");
    const cleanup = await setup()({} as never);
    expect(stubContainerWidthPx).not.toHaveBeenCalled();
    expect(cleanup).toBeTypeOf("function");
    if (typeof cleanup === "function") {
      expect(() => cleanup()).not.toThrow();
    }
  });
});

describe("Branches list RemoveTagPartialFailure with two selected rows", () => {
  it(
    "removes, retries the second row and removes again, keyed by the two first rows",
    async () => {
      const firstId = firstRow?.id ?? "";
      const secondId = secondRow?.id ?? "";
      wireRemoveTagPartialFailure({
        retryArtifactIds: [`artifact-${secondId}`],
        selectedArtifactIds: [`artifact-${firstId}`, `artifact-${secondId}`],
      });
      const canvasElement = mountCanvas();

      await expect(
        playOf(RemoveTagPartialFailure)?.({ canvasElement })
      ).resolves.toBeUndefined();

      expect(vi.mocked(selectListRows).mock.calls).toEqual([
        [canvasElement, [firstId, secondId]],
        [canvasElement, [firstId, secondId]],
      ]);
      expect(vi.mocked(deselectListRow)).toHaveBeenCalledWith(
        canvasElement,
        firstId
      );
      expect(vi.mocked(failNextBulkTagWrite)).toHaveBeenCalledWith([
        `artifact-${secondId}`,
      ]);
      expect(vi.mocked(expectListRowTagMembership).mock.calls).toEqual([
        [canvasElement, firstId, false],
        [canvasElement, secondId, true],
        [canvasElement, secondId, false],
        [canvasElement, firstId, true],
        [canvasElement, secondId, true],
        [canvasElement, firstId, false],
        [canvasElement, secondId, true],
      ]);
    },
    CASE_TIMEOUT_MS
  );
});
