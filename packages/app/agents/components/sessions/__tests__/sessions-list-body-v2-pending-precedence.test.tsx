import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderSessionsListBody } from "../sessions-list-body-v2";
import { SESSIONS_LIST_LOADING_LABEL } from "../sessions-list-loading-labels";

const SKELETON_TEST_ID = "sessions-list-skeleton";
const GENUINE_EMPTY_TITLE = "No sessions yet";

function renderBody(
  overrides: Partial<Parameters<typeof renderSessionsListBody>[0]>
) {
  return render(
    <div>
      {renderSessionsListBody({
        filtersActive: false,
        hasConnectedAgent: true,
        isAwaitingClampedPage: false,
        isError: false,
        isPending: false,
        isPlaceholderPage: false,
        isSyncing: false,
        listNarrowed: false,
        onClearFilters: () => {},
        onShowAllTime: () => {},
        rowCount: 0,
        showAllTimeOffered: false,
        stallPhase: "none",
        ...overrides,
      })}
    </div>
  );
}

describe("renderSessionsListBody pending precedence", () => {
  it("covers held rows with the skeleton while a clamped page loads", () => {
    renderBody({ isAwaitingClampedPage: true, rowCount: 25 });

    expect(screen.getByTestId(SKELETON_TEST_ID)).not.toBeNull();
  });

  it("covers held rows with the skeleton while a pending read is in flight", () => {
    renderBody({ isPending: true, rowCount: 25 });

    expect(screen.getByTestId(SKELETON_TEST_ID)).not.toBeNull();
  });

  it("yields to the rows once the read has settled", () => {
    renderBody({ rowCount: 25 });

    expect(screen.queryByTestId(SKELETON_TEST_ID)).toBeNull();
    expect(screen.queryByText(GENUINE_EMPTY_TITLE)).toBeNull();
  });

  it("still reaches the honest empty state on a settled zero-row read", () => {
    renderBody({});

    expect(screen.getByText(GENUINE_EMPTY_TITLE)).not.toBeNull();
    expect(screen.queryByTestId(SKELETON_TEST_ID)).toBeNull();
  });

  it("covers an empty placeholder frame with the skeleton, not the empty state", () => {
    renderBody({ isPlaceholderPage: true });

    expect(screen.getByTestId(SKELETON_TEST_ID)).not.toBeNull();
    expect(screen.queryByText(GENUINE_EMPTY_TITLE)).toBeNull();
  });

  it("keeps the rows a placeholder frame is holding", () => {
    renderBody({ isPlaceholderPage: true, rowCount: 25 });

    expect(screen.queryByTestId(SKELETON_TEST_ID)).toBeNull();
    expect(screen.queryByText(GENUINE_EMPTY_TITLE)).toBeNull();
  });

  it("shows the host's loading copy over an empty placeholder frame", () => {
    renderBody({
      isPlaceholderPage: true,
      loadingLabel: SESSIONS_LIST_LOADING_LABEL,
    });

    expect(screen.getByRole("status").textContent).toContain(
      SESSIONS_LIST_LOADING_LABEL
    );
    expect(screen.queryByTestId(SKELETON_TEST_ID)).toBeNull();
    expect(screen.queryByText(GENUINE_EMPTY_TITLE)).toBeNull();
  });

  it("leaves a loading-copy host's held-rows frame unchanged by the placeholder flag", () => {
    const withoutFlag = renderBody({
      loadingLabel: SESSIONS_LIST_LOADING_LABEL,
      rowCount: 25,
    }).container.innerHTML;
    const withFlag = renderBody({
      isPlaceholderPage: true,
      loadingLabel: SESSIONS_LIST_LOADING_LABEL,
      rowCount: 25,
    }).container.innerHTML;

    expect(withFlag).toBe(withoutFlag);
    expect(withFlag).toContain(SESSIONS_LIST_LOADING_LABEL);
  });
});
