import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { DocumentRowData } from "../../../documents/lib/artifact-row-adapter";
import { makeArtifact } from "../../../shared/test-fixtures/documents";
import {
  MY_TASKS_UNDRAWABLE_PAGE_DESCRIPTION,
  MY_TASKS_UNDRAWABLE_PAGE_TITLE,
  MyTasksCardView,
} from "../my-tasks-card-view";

const ANY_RANGE_READOUT = /^Showing /;
const ADJUST_FILTER_COPY = /adjusting your filter/i;
const ANY_ON_THIS_PAGE_NOTE = /^Only \d+ of this page/;

const BOARD_TEST_ID = "kanban";
const EMPTY_STATE_TEST_ID = "queue-clear";

function cardsOf(count: number): DocumentRowData[] {
  return Array.from({ length: count }, (_unused, i) =>
    makeArtifact({ id: `doc-${i}`, assigneeId: "user-1" })
  );
}

function renderCardView(
  overrides: Partial<React.ComponentProps<typeof MyTasksCardView>> = {}
) {
  const props: React.ComponentProps<typeof MyTasksCardView> = {
    artifacts: cardsOf(50),
    assigneeId: "user-1",
    board: <div data-testid={BOARD_TEST_ID} />,
    emptyState: <div data-testid={EMPTY_STATE_TEST_ID} />,
    isError: false,
    isLoading: false,
    isNarrowed: false,
    isUserLoading: false,
    offset: 0,
    onClearFilters: vi.fn(),
    onPageChange: vi.fn(),
    onRetry: vi.fn(),
    page: 0,
    pageCount: 50,
    total: 137,
    totalPages: 3,
    ...overrides,
  };
  return render(<MyTasksCardView {...props} />);
}

describe("MyTasksCardView pagination (ISS-4576)", () => {
  it("states the server's real total, not the page length", () => {
    renderCardView();

    expect(screen.getByText("Showing 1-50 of 137 artifacts")).toBeTruthy();
  });

  it("anchors the range on the offset the server reports applying", () => {
    renderCardView({
      artifacts: cardsOf(50),
      offset: 50,
      page: 1,
      pageCount: 50,
    });

    expect(screen.getByText("Showing 51-100 of 137 artifacts")).toBeTruthy();
  });

  it("reports a short final page as its real span", () => {
    renderCardView({
      artifacts: cardsOf(37),
      offset: 100,
      page: 2,
      pageCount: 37,
    });

    expect(screen.getByText("Showing 101-137 of 137 artifacts")).toBeTruthy();
  });

  it("exposes page controls when more than one page exists", () => {
    renderCardView();

    expect(screen.getByText("2")).toBeTruthy();
  });

  it("announces the range to assistive tech so a page turn is not silent", () => {
    renderCardView();

    expect(screen.getByRole("status").textContent).toContain(
      "Showing 1-50 of 137 artifacts"
    );
  });
});

describe("MyTasksCardView footer anchor (ISS-4682 item 3)", () => {
  it("keeps the range line and moves the caveat to a second line", () => {
    renderCardView({ artifacts: cardsOf(49), pageCount: 50 });

    expect(screen.getByText("Showing 1-50 of 137 artifacts")).toBeTruthy();
    expect(
      screen.getByText("Only 49 of this page's 50 artifacts are shown.")
    ).toBeTruthy();
    expect(
      screen.queryByText("Showing 49 of 50 tasks on this page")
    ).toBeNull();
    expect(
      screen.queryByText("Showing 49 of 50 artifacts on this page")
    ).toBeNull();
  });

  it("adds no caveat line to a page the board drew in full", () => {
    renderCardView({});

    expect(screen.getByText("Showing 1-50 of 137 artifacts")).toBeTruthy();
    expect(screen.queryByText(ANY_ON_THIS_PAGE_NOTE)).toBeNull();
  });
});

describe("MyTasksCardView empty-vs-no-match (ISS-4576)", () => {
  it("shows the truly-empty state when the server counts zero assigned artifacts", () => {
    renderCardView({ artifacts: [], pageCount: 0, total: 0, totalPages: 1 });

    expect(screen.getByTestId(EMPTY_STATE_TEST_ID)).toBeTruthy();
    expect(screen.queryByTestId(BOARD_TEST_ID)).toBeNull();
  });

  it("shows the no-match state with a way out when a filter emptied a non-empty queue", () => {
    renderCardView({
      artifacts: [],
      isNarrowed: true,
      pageCount: 50,
    });

    expect(screen.getByText("No items match your filters")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Clear filters" })).toBeTruthy();
    expect(screen.queryByTestId(EMPTY_STATE_TEST_ID)).toBeNull();
  });

  it("withholds the footer entirely when the queue is empty", () => {
    renderCardView({ artifacts: [], pageCount: 0, total: 0, totalPages: 1 });

    expect(screen.queryByText(ANY_RANGE_READOUT)).toBeNull();
  });
});

describe("MyTasksCardView all-undrawable page (ISS-4682 item 4)", () => {
  it("names what is actually true instead of blaming an unset filter", () => {
    renderCardView({ artifacts: [], pageCount: 50 });

    expect(screen.getByText(MY_TASKS_UNDRAWABLE_PAGE_TITLE)).toBeTruthy();
    expect(screen.getByText(MY_TASKS_UNDRAWABLE_PAGE_DESCRIPTION)).toBeTruthy();
    expect(screen.queryByText(ADJUST_FILTER_COPY)).toBeNull();
    expect(screen.queryByRole("button", { name: "Clear filters" })).toBeNull();
  });

  it("still routes a genuinely filtered empty page to the no-match state", () => {
    renderCardView({ artifacts: [], isNarrowed: true, pageCount: 50 });

    expect(screen.getByText("No items match your filters")).toBeTruthy();
    expect(screen.queryByText(MY_TASKS_UNDRAWABLE_PAGE_TITLE)).toBeNull();
  });
});

describe("MyTasksCardView degraded reads (ISS-4576)", () => {
  it("surfaces a retryable error instead of an empty board when the read fails", () => {
    renderCardView({ artifacts: [], isError: true, pageCount: 0, total: 0 });

    expect(screen.getByText("Couldn't load your artifacts")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByTestId(EMPTY_STATE_TEST_ID)).toBeNull();
  });

  it("does not state a range while the page is still loading", () => {
    renderCardView({ artifacts: [], isLoading: true, pageCount: 0 });

    expect(screen.queryByText(ANY_RANGE_READOUT)).toBeNull();
  });

  it("hands the loading and signed-out states to the board", () => {
    for (const overrides of [
      { isLoading: true },
      { assigneeId: null },
      { isUserLoading: true },
    ]) {
      const { unmount } = renderCardView(overrides);
      expect(screen.getByTestId(BOARD_TEST_ID)).toBeTruthy();
      expect(screen.queryByTestId(EMPTY_STATE_TEST_ID)).toBeNull();
      unmount();
    }
  });
});

describe("MyTasksCardView unsettled page (ISS-13467 AC-4, DT-25)", () => {
  it("shows the readout and a live pager while the page on screen is the page named", () => {
    renderCardView({ isPageUnsettled: false });

    expect(screen.getByText("Showing 1-50 of 137 artifacts")).toBeTruthy();
    expect(screen.getByLabelText("Go to next page")).not.toHaveAttribute(
      "aria-disabled",
      "true"
    );
  });

  it("locks the pager and withholds the readout while the next page loads", () => {
    renderCardView({ isPageUnsettled: true });

    const next = screen.getByLabelText("Go to next page");
    expect(next).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByLabelText("Go to previous page")).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    expect(screen.getByText(ANY_RANGE_READOUT)).toHaveClass("invisible");
  });
});
