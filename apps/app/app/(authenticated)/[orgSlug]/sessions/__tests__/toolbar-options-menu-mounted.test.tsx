import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TOTAL_ESTIMATED_COST_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import {
  SESSIONS_TOOLBAR_COLUMN_LABEL,
  SESSIONS_TOOLBAR_FACET_GROUPS,
  SESSIONS_TOOLBAR_FILTER_BUTTON,
  SESSIONS_TOOLBAR_OPTIONS_BUTTON,
  SESSIONS_TOOLBAR_SUMMARY_CARD_LABELS,
  SESSIONS_TOOLBAR_VIEW_BUTTON,
  SessionsToolbarMountHarness,
  sessionsToolbarOptionsRow,
} from "@repo/app/agents/components/sessions/__tests__/sessions-toolbar-mount-harness";
import {
  createAgentSessionListItemFixture,
  createAgentSessionUsageSummaryFixture,
} from "@repo/app/agents/components/sessions/session-list-fixtures";
import { SESSIONS_EXPORT_CSV_LABEL } from "@repo/app/agents/components/sessions/sessions-options-menu";
import { SessionStatusFacetValue } from "@repo/app/agents/lib/session-status-filters";
import { SESSIONS_COST_COLUMN_ID } from "@repo/app/agents/lib/sessions-table-columns";
import { SESSIONS_COLUMN_LABELS } from "@repo/app/agents/lib/sessions-total-estimated-cost-columns";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { PRIORITY_COLUMN_LABEL } from "@repo/app/shared/lib/priority-constants";
import { summaryBandRankProbe } from "@repo/app/shared/testing/summary-band-rank-probe";
import { GRID_TABLE_METRIC_BAND_TEST_ID } from "@repo/design-system/components/ui/grid-table-list-surface";
import { TABLE_FILTER_DEFAULT_LABELS } from "@repo/design-system/components/ui/table-filters";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import type { NavigationAdapter } from "@repo/navigation/navigation-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import SessionsPage from "../page";

const SESSIONS_COST_COLUMN_MENU_LABEL =
  SESSIONS_COLUMN_LABELS[SESSIONS_COST_COLUMN_ID];

const {
  searchParamsMock,
  useAgentSessionsMock,
  useAgentSessionsPageDataMock,
  useAgentSessionUsageMock,
  viewReadyOverrideMock,
} = vi.hoisted<{
  searchParamsMock: URLSearchParams;
  useAgentSessionsMock: Mock;
  useAgentSessionsPageDataMock: Mock;
  useAgentSessionUsageMock: Mock;
  viewReadyOverrideMock: { value: boolean | null };
}>(() => ({
  searchParamsMock: new URLSearchParams(),
  useAgentSessionsMock: vi.fn(),
  useAgentSessionsPageDataMock: vi.fn(),
  useAgentSessionUsageMock: vi.fn(),
  viewReadyOverrideMock: { value: null },
}));

vi.mock("@repo/app/agents/hooks/use-agent-sessions", () => ({
  useAgentSessions: useAgentSessionsMock,
  useAgentSessionsPageData: useAgentSessionsPageDataMock,
  useAgentSessionUsage: useAgentSessionUsageMock,
}));

vi.mock(
  "@repo/app/agents/hooks/use-agent-sessions-keyset-groups",
  async (importOriginal) => {
    const actual: Record<string, unknown> = await importOriginal();
    const { walkFromListRead } = await import(
      "../../../__tests__/sessions-keyset-walk-mock"
    );
    return {
      ...actual,
      useAgentSessionsKeysetRead: (
        filters: Record<string, unknown>,
        options: { enabled: boolean; limit: number }
      ) => ({
        walk: walkFromListRead(useAgentSessionsMock(filters, options)),
        sources: null,
      }),
    };
  }
);

vi.mock("@repo/app/agents/hooks/use-has-connected-agent", () => ({
  useHasConnectedAgent: () => ({ data: undefined }),
}));

vi.mock("@repo/app/agents/hooks/use-sessions-view-state", async (original) => {
  const actual =
    await original<
      typeof import("@repo/app/agents/hooks/use-sessions-view-state")
    >();
  return {
    ...actual,
    useSessionsViewState: (persistKey?: string) => {
      const state = actual.useSessionsViewState(persistKey);
      if (viewReadyOverrideMock.value === null) {
        return state;
      }
      return { ...state, isViewReady: viewReadyOverrideMock.value };
    },
  };
});

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: () => searchParamsMock,
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({
    back: vi.fn(),
    navigate: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
}));

vi.mock("@repo/navigation/use-path", () => ({
  usePath: () => "/acme/sessions",
}));

vi.mock("@/app/(authenticated)/components/header", () => ({
  Header: ({ children }: { children?: ReactNode }) => (
    <div data-testid="header">{children}</div>
  ),
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

const USAGE = createAgentSessionUsageSummaryFixture(
  AgentSessionViewerScope.Organization,
  { totalSessions: 1 }
);

function renderSessionsPage(enabledFlags: readonly string[] = []) {
  return render(
    <SessionsToolbarMountHarness enabledFlags={enabledFlags}>
      <NavigationProvider adapter={mockedQueryNavigation()}>
        <SessionsPage />
      </NavigationProvider>
    </SessionsToolbarMountHarness>
  );
}

function mockedQueryNavigation(): NavigationAdapter {
  const { adapter } = createMemoryNavigation();
  return {
    ...adapter,
    usePathValue: () => "/acme/sessions",
    useSearchParamsSnapshot: () => searchParamsMock,
  };
}

const STATUS_CHIP_TEXT = /^Status: \S+$/;

const STATUS_FACET_ROW_NAME = /^Status\d*$/;

function lastSessionsRequest(): { statuses?: readonly string[] } | undefined {
  return useAgentSessionsMock.mock.calls.at(-1)?.[0] as
    | { statuses?: readonly string[] }
    | undefined;
}

function statusChipLabel(status: string): string {
  return `Status: ${sessionStatusWord(status)}`;
}

function statusChipLabels(): string[] {
  return [...document.querySelectorAll("*")]
    .filter((node) => node.children.length === 0)
    .map((node) => node.textContent?.trim() ?? "")
    .filter((text) => STATUS_CHIP_TEXT.test(text));
}

async function openStatusSubmenu(
  user: ReturnType<typeof userEvent.setup>
): Promise<{ facetRowName: string; optionNames: string[] }> {
  await openFilterFieldMenu(user);
  const facetRow = screen.getByRole("menuitem", {
    name: STATUS_FACET_ROW_NAME,
  });
  const facetRowName = facetRow.textContent?.trim() ?? "";
  fireEvent.keyDown(facetRow, { key: "ArrowRight" });
  const submenu = (await screen.findAllByRole("menu")).at(-1) as HTMLElement;
  return {
    facetRowName,
    optionNames: within(submenu)
      .getAllByRole("menuitem")
      .map((option) => option.textContent?.trim() ?? ""),
  };
}

async function openOptionsMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    screen.getByRole("button", { name: SESSIONS_TOOLBAR_OPTIONS_BUTTON })
  );
  return screen.getByRole("menu");
}

beforeEach(() => {
  localStorage.clear();
  viewReadyOverrideMock.value = null;
  for (const key of [...new Set(searchParamsMock.keys())]) {
    searchParamsMock.delete(key);
  }
  const list = { items: [createAgentSessionListItemFixture()], total: 1 };
  useAgentSessionsMock.mockReset();
  useAgentSessionsMock.mockReturnValue({ data: list, isLoading: false });
  useAgentSessionsPageDataMock.mockReset();
  useAgentSessionsPageDataMock.mockReturnValue({
    data: { list, usage: USAGE },
    isLoading: false,
    isLoadingError: false,
  });
  useAgentSessionUsageMock.mockReset();
  useAgentSessionUsageMock.mockReturnValue({ data: USAGE, isLoading: false });
});

describe("ISS-7725 — web Sessions adapter mounts the real toolbar", () => {
  it("renders the real toolbar's own controls, not a stand-in's prop markers", async () => {
    const user = userEvent.setup();
    renderSessionsPage();

    expect(
      screen.getByRole("button", { name: SESSIONS_TOOLBAR_VIEW_BUTTON })
    ).toBeVisible();
    await openFilterFieldMenu(user);
    for (const group of SESSIONS_TOOLBAR_FACET_GROUPS) {
      expect(screen.getByRole("menuitem", { name: group })).toBeVisible();
    }
  });

  it("mounts the Options menu with its column rows", async () => {
    const user = userEvent.setup();
    renderSessionsPage([]);
    expect(
      sessionsToolbarOptionsRow(
        await openOptionsMenu(user),
        SESSIONS_TOOLBAR_COLUMN_LABEL
      )
    ).toBeVisible();
  });

  it("offers the shown-by-default Priority column a switch, because the host opts in", async () => {
    const user = userEvent.setup();
    renderSessionsPage([]);

    const menu = await openOptionsMenu(user);

    expect(
      sessionsToolbarOptionsRow(menu, PRIORITY_COLUMN_LABEL)
    ).toBeVisible();
  });

  it("keeps the Cost column toggle and the Cost card row under different names (ISS-10636)", async () => {
    const user = userEvent.setup();
    renderSessionsPage([]);

    const menu = await openOptionsMenu(user);

    expect(
      sessionsToolbarOptionsRow(menu, SESSIONS_COST_COLUMN_MENU_LABEL)
    ).toBeVisible();
    expect(
      sessionsToolbarOptionsRow(menu, TOTAL_ESTIMATED_COST_LABEL)
    ).toBeVisible();
  });

  it("refuses a retired status restored from the URL — no option, no request value, no chip (ISS-10629)", async () => {
    const user = userEvent.setup();
    for (const retired of ["waiting", "stale", "unknown"]) {
      searchParamsMock.append("status", retired);
    }
    searchParamsMock.append("status", SESSION_STATUS.ACTIVE);
    renderSessionsPage();

    expect(lastSessionsRequest()?.statuses).toEqual([SESSION_STATUS.ACTIVE]);

    expect(statusChipLabels()).toEqual([
      statusChipLabel(SessionStatusFacetValue.Active),
    ]);

    const status = await openStatusSubmenu(user);
    expect(status.facetRowName).toBe("Status1");
    expect(status.optionNames).toEqual([
      sessionStatusWord(SessionStatusFacetValue.Active),
      sessionStatusWord(SessionStatusFacetValue.Inactive),
      sessionStatusWord(SessionStatusFacetValue.Error),
    ]);
  });

  it("offers the export row only once the saved-view restore gate has opened", async () => {
    const user = userEvent.setup();
    viewReadyOverrideMock.value = false;
    const heldRender = renderSessionsPage([]);

    expect(
      within(await openOptionsMenu(user)).queryByRole("menuitem", {
        name: SESSIONS_EXPORT_CSV_LABEL,
      })
    ).toBeNull();
    heldRender.unmount();

    viewReadyOverrideMock.value = true;
    renderSessionsPage([]);
    expect(
      within(await openOptionsMenu(user)).getByRole("menuitem", {
        name: SESSIONS_EXPORT_CSV_LABEL,
      })
    ).toBeVisible();
  });

  it("hides every summary card from the real menu and drops the empty band with them", async () => {
    const user = userEvent.setup();
    renderSessionsPage([]);

    expect(screen.getByTestId(GRID_TABLE_METRIC_BAND_TEST_ID)).toBeVisible();
    expect(
      document.querySelectorAll('[data-slot="card"]').length
    ).toBeGreaterThan(0);

    const menu = await openOptionsMenu(user);
    for (const label of SESSIONS_TOOLBAR_SUMMARY_CARD_LABELS) {
      await user.click(sessionsToolbarOptionsRow(menu, label));
    }

    expect(document.querySelectorAll('[data-slot="card"]')).toHaveLength(0);
    expect(screen.queryByTestId(GRID_TABLE_METRIC_BAND_TEST_ID)).toBeNull();
  });

  it("lays ONE Sessions strip whose every card spans the band (ISS-11472)", () => {
    useAgentSessionUsageMock.mockReturnValue({
      data: { ...USAGE, mergedLocPerDollar: 120, mergedPrCount: 2 },
      isLoading: false,
    });
    renderSessionsPage([]);

    const probe = summaryBandRankProbe(document.body);
    expect(probe.strips).toBe(1);
    expect(probe.cards).toBeGreaterThan(0);
    expect(probe.stretchingCards).toBe(probe.cards);
  });
});

function sessionStatusWord(status: string): string {
  return artifactStatusLabel(sessionStatusView("status-label", status));
}

/**
 * Opens the REAL Filter popover, then its Add filter menu, where the facet
 * rows sit since ISS-14519.
 */
async function openFilterFieldMenu(user: ReturnType<typeof userEvent.setup>) {
  await user.click(
    screen.getByRole("button", { name: SESSIONS_TOOLBAR_FILTER_BUTTON })
  );
  await user.click(
    within(
      screen.getByRole("dialog", { name: SESSIONS_TOOLBAR_FILTER_BUTTON })
    ).getByRole("button", { name: TABLE_FILTER_DEFAULT_LABELS.addFilter })
  );
}
