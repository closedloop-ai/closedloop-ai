import {
  BranchTraceCompletenessState,
  type BranchTraceResult,
  BranchTraceUnavailableReason,
} from "@repo/api/src/types/branch-trace";
import { ArtifactDetailTab } from "@repo/app/shared/lib/artifact-detail-tab";
import {
  completeSessionsTrace,
  partialSessionsTrace,
  sessionsPanelDetail,
} from "@repo/app/test/fixtures/sessions-timeline/panel-fixtures";
import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  renderBranchShell,
  resetBranchShellTestState,
} from "../../__tests__/branch-shell-integration-test-helpers";
import { BranchShellView } from "../../branch-shell-view";

const traceQuery = vi.hoisted(() => ({
  current: {
    data: undefined as BranchTraceResult | undefined,
    isLoading: true,
    isFetchNextPageError: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    loadMore: vi.fn(),
    retryPage: vi.fn(),
  },
}));

vi.mock("../../../hooks/use-branch-trace-pages", () => ({
  useBranchTracePages: () => traceQuery.current,
}));

beforeEach(() => {
  resetBranchShellTestState();
  traceQuery.current = {
    data: undefined,
    isLoading: true,
    isFetchNextPageError: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    loadMore: vi.fn(),
    retryPage: vi.fn(),
  };
});

describe("canonical Branch shell timeline (ISS-10799)", () => {
  it("shows the existing skeleton while its lazy trace is loading", () => {
    renderTimeline();
    expect(document.querySelector('[data-slot="skeleton"]')).not.toBeNull();
    expect(
      screen.queryByText("Combined session trace", { exact: false })
    ).toBeNull();
  });

  it("renders the loaded trace from the shell's query", () => {
    traceQuery.current.data = completeSessionsTrace;
    traceQuery.current.isLoading = false;
    renderTimeline();
    expect(
      screen.getByText("Combined session trace", { exact: false })
    ).toHaveTextContent("2 sessions");
  });

  it("retains loaded Sessions when another Session is unavailable", () => {
    traceQuery.current.data = partialSessionsTrace;
    traceQuery.current.isLoading = false;
    renderTimeline();
    expect(
      screen.getByText(
        "Fixture: Implemented the selected-cycle detail panels and responsive layout."
      )
    ).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Unavailable: Fixture: Review Branch Details."
    );
  });

  it("retries a failed later page without replacing the loaded trace and disables duplicate retry", () => {
    const incomplete = {
      state: BranchTraceCompletenessState.Incomplete,
      reason: BranchTraceUnavailableReason.PageFailure,
    } as const;
    traceQuery.current = {
      ...traceQuery.current,
      data: {
        ...completeSessionsTrace,
        completeness: incomplete,
        aggregateCompleteness: incomplete,
      },
      isLoading: false,
      isFetchNextPageError: true,
      hasNextPage: true,
    };
    const view = renderTimeline();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(traceQuery.current.retryPage).toHaveBeenCalledOnce();
    expect(
      screen.getByText("Combined session trace", { exact: false })
    ).toBeVisible();
    traceQuery.current.isFetchingNextPage = true;
    view.rerender(timeline());
    expect(screen.getByRole("button", { name: "Retry" })).toBeDisabled();
  });

  it("retains the existing unavailable notice when the trace did not arrive", () => {
    traceQuery.current.isLoading = false;
    renderTimeline();
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Session trace unavailable"
    );
    expect(document.querySelector("[data-branch-sessions-state]")).toBeNull();
  });
});

function timeline() {
  return (
    <BranchShellView
      backHref="/branches"
      branchId={sessionsPanelDetail.id}
      detail={sessionsPanelDetail}
      isError={false}
      isLoading={false}
    />
  );
}

function renderTimeline() {
  return renderBranchShell(timeline(), { tab: ArtifactDetailTab.Sessions });
}
