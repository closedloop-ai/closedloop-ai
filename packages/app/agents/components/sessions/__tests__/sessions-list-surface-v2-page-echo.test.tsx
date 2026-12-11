import {
  AgentSessionListCapability,
  type AgentSessionListPageInfo,
} from "@repo/api/src/types/agent-session-list-contract";
import { DEFAULT_SESSION_FACET_FILTERS } from "@repo/app/agents/lib/session-filter-adapter";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { SessionsListReadState } from "@repo/app/agents/lib/sessions-list-read-state";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { EMPTY_TABLE_GROUPING } from "@repo/design-system/components/ui/table-toolbar-model";
import { GridInteractionState } from "@repo/design-system/lib/grid-interaction-contract";
import { render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";
import type { SessionsListViewState } from "../sessions-list-view-state";

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});

const PAGE_SIZE = 10;

const SERVED_PAGE = 2;

const REQUESTED_PAGE = 12;

const DEEP_TOTAL = 300;

const SERVED_ECHO: AgentSessionListPageInfo = {
  capability: AgentSessionListCapability.ServerPaginationV1,
  limit: PAGE_SIZE,
  offset: SERVED_PAGE * PAGE_SIZE,
};

function baseView(
  overrides: Partial<SessionsListViewState> = {}
): SessionsListViewState {
  return {
    sortBy: null,
    sortDir: "asc",
    grouping: EMPTY_TABLE_GROUPING,
    facets: DEFAULT_SESSION_FACET_FILTERS,
    dateRange: DEFAULT_DATE_RANGE,
    visibleColumnIds: new Set(["status"]),
    page: REQUESTED_PAGE,
    scopeUserId: null,
    ...overrides,
  };
}

function serverRows(from: number, count: number): readonly SessionTableRow[] {
  return Array.from({ length: count }, (_, index) =>
    createSessionTableRowFixture({
      id: `ses-${from + index}`,
      name: `agent/row-${from + index}`,
    })
  );
}

function EchoHost({
  applyReportedPage = true,
  initialView,
  isError = false,
  isPlaceholderPage = false,
  onRead,
  pageInfo,
  totalRows,
}: {
  applyReportedPage?: boolean;
  initialView: SessionsListViewState;
  isError?: boolean;
  isPlaceholderPage?: boolean;
  onRead: (offset: number) => void;
  pageInfo?: AgentSessionListPageInfo;
  totalRows: number;
}) {
  const [view, setView] = useState(initialView);
  return (
    <SessionsListSurfaceV2
      controlledView={{
        onChange: (next) => {
          if (applyReportedPage) {
            setView(next);
          }
          onRead(next.page * PAGE_SIZE);
        },
        totalRows,
        value: view,
      }}
      isError={isError}
      isPlaceholderPage={isPlaceholderPage}
      pageInfo={pageInfo}
      pageSize={PAGE_SIZE}
      rows={serverRows(SERVED_PAGE * PAGE_SIZE + 1, PAGE_SIZE)}
      usage={undefined}
    />
  );
}

let restoreContainerWidth: (() => void) | null = null;

afterEach(() => {
  restoreContainerWidth?.();
  restoreContainerWidth = null;
});

describe("SessionsListSurfaceV2 page echo (ISS-9555)", () => {
  it("states the page the producer served, not the one the host asked for", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onRead = vi.fn();
    render(
      <EchoHost
        initialView={baseView()}
        onRead={onRead}
        pageInfo={SERVED_ECHO}
        totalRows={DEEP_TOTAL}
      />
    );

    expect(onRead).toHaveBeenCalledWith(SERVED_PAGE * PAGE_SIZE);
    expect(
      screen.getByText(`Showing 21-30 of ${DEEP_TOTAL} sessions`)
    ).toBeInTheDocument();
  });

  it("states the served page on the frame before its own correction settles", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onRead = vi.fn();
    render(
      <EchoHost
        applyReportedPage={false}
        initialView={baseView()}
        onRead={onRead}
        pageInfo={SERVED_ECHO}
        totalRows={DEEP_TOTAL}
      />
    );

    expect(onRead).toHaveBeenCalledWith(SERVED_PAGE * PAGE_SIZE);
    expect(
      screen.getByText(`Showing 21-30 of ${DEEP_TOTAL} sessions`)
    ).toBeInTheDocument();
  });

  it("ignores the previous page's echo while its rows are held as a placeholder", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onRead = vi.fn();
    render(
      <EchoHost
        initialView={baseView({ page: SERVED_PAGE + 1 })}
        isPlaceholderPage
        onRead={onRead}
        pageInfo={SERVED_ECHO}
        totalRows={DEEP_TOTAL}
      />
    );

    expect(onRead).not.toHaveBeenCalled();
  });

  it("maps retained placeholder rows to the mastered loading state", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const { container } = renderMasteredEchoHost({
      initialView: baseView(),
      isPlaceholderPage: true,
    });

    expect(contractWrapper(container)).toHaveAttribute(
      "data-interaction-state",
      GridInteractionState.Loading
    );
    expect(contractWrapper(container)).toHaveAttribute("aria-busy", "true");
  });

  it("maps retained failed-read rows to the mastered error state", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const { container } = renderMasteredEchoHost({
      initialView: baseView(),
      isError: true,
    });

    expect(contractWrapper(container)).toHaveAttribute(
      "data-interaction-state",
      GridInteractionState.Error
    );
    expect(contractWrapper(container)).not.toHaveAttribute("aria-invalid");
  });

  it("derives in place when the producer sent no echo, and asks for nothing more", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onRead = vi.fn();
    render(
      <EchoHost
        initialView={baseView()}
        onRead={onRead}
        totalRows={DEEP_TOTAL}
      />
    );

    expect(onRead).not.toHaveBeenCalled();
    expect(
      screen.getByText(`Showing 121-130 of ${DEEP_TOTAL} sessions`)
    ).toBeInTheDocument();
  });

  it("keeps the client repair for an out-of-range page with no echo", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onRead = vi.fn();
    render(
      <EchoHost initialView={baseView()} onRead={onRead} totalRows={25} />
    );

    expect(onRead).toHaveBeenCalledWith(20);
  });

  it("falls back to the derivation when the echo cannot name a page", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onRead = vi.fn();
    render(
      <EchoHost
        initialView={baseView()}
        onRead={onRead}
        pageInfo={{ ...SERVED_ECHO, offset: 23 }}
        totalRows={25}
      />
    );

    expect(onRead).toHaveBeenCalledWith(20);
  });

  it("falls back when the producer paged in a size the reader is not paging in", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onRead = vi.fn();
    render(
      <EchoHost
        initialView={baseView()}
        onRead={onRead}
        pageInfo={{ ...SERVED_ECHO, limit: 2, offset: 100 }}
        totalRows={25}
      />
    );

    expect(onRead).toHaveBeenCalledWith(20);
  });

  it("holds the skeleton, not the empty state, while an out-of-range page is corrected", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    const onRead = vi.fn();
    render(<CorrectionHost onRead={onRead} />);

    expect(onRead).toHaveBeenCalledWith(CORRECTED_PAGE * PAGE_SIZE);
    expect(screen.getByTestId(SKELETON_TEST_ID)).toBeInTheDocument();
    for (const title of SETTLED_EMPTY_TITLES) {
      expect(screen.queryByText(title)).toBeNull();
    }
  });
});

const SKELETON_TEST_ID = "sessions-list-skeleton";

const SETTLED_EMPTY_TITLES = [
  "No sessions yet",
  "No matching sessions",
  "No sessions synced yet",
];

const OUT_OF_RANGE_PAGE = 10;

const SHRUNK_TOTAL = 30;

const CORRECTED_PAGE = 2;

const OUT_OF_RANGE_ECHO: AgentSessionListPageInfo = {
  capability: AgentSessionListCapability.ServerPaginationV1,
  limit: PAGE_SIZE,
  offset: OUT_OF_RANGE_PAGE * PAGE_SIZE,
};

const NO_ROWS: readonly SessionTableRow[] = [];

function CorrectionHost({ onRead }: { onRead: (offset: number) => void }) {
  const [view, setView] = useState(() => baseView({ page: OUT_OF_RANGE_PAGE }));
  const isSettledFrame = view.page === OUT_OF_RANGE_PAGE;
  return (
    <SessionsListSurfaceV2
      controlledView={{
        onChange: (next) => {
          setView(next);
          onRead(next.page * PAGE_SIZE);
        },
        readState: isSettledFrame
          ? SessionsListReadState.Settled
          : SessionsListReadState.Placeholder,
        ...(isSettledFrame ? { totalRows: SHRUNK_TOTAL } : {}),
        value: view,
      }}
      isPlaceholderPage={!isSettledFrame}
      pageInfo={OUT_OF_RANGE_ECHO}
      pageSize={PAGE_SIZE}
      rows={NO_ROWS}
      usage={undefined}
    />
  );
}

function renderMasteredEchoHost({
  initialView,
  isError = false,
  isPlaceholderPage = false,
}: {
  initialView: SessionsListViewState;
  isError?: boolean;
  isPlaceholderPage?: boolean;
}) {
  return render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: [],
      })}
    >
      <EchoHost
        initialView={initialView}
        isError={isError}
        isPlaceholderPage={isPlaceholderPage}
        onRead={() => undefined}
        totalRows={DEEP_TOTAL}
      />
    </FeatureFlagAdapterProvider>
  );
}

function contractWrapper(container: HTMLElement): HTMLElement {
  const wrapper = container.querySelector<HTMLElement>(
    '[data-grid-interaction-contract="pointer-hover"]'
  );
  if (!wrapper) {
    throw new Error("pointer interaction contract is not rendered");
  }
  return wrapper;
}
