import { GRID_TABLE_METRIC_BAND_TEST_ID } from "@closedloop-ai/design-system/components/ui/grid-table-list-surface";
import { TABLE_FILTER_DEFAULT_LABELS } from "@closedloop-ai/design-system/components/ui/table-filters";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { ReadSource } from "@repo/api/src/types/read-source";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import {
  SESSIONS_TOOLBAR_FACET_GROUPS,
  SESSIONS_TOOLBAR_FILTER_BUTTON,
  SESSIONS_TOOLBAR_OPTIONS_BUTTON,
  SESSIONS_TOOLBAR_SUMMARY_CARD_LABELS,
  SessionsToolbarMountHarness,
  sessionsToolbarOptionsRow,
} from "@repo/app/agents/components/sessions/__tests__/sessions-toolbar-mount-harness";
import { createAgentSessionUsageSummaryFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { SESSIONS_EXPORT_CSV_LABEL } from "@repo/app/agents/components/sessions/sessions-options-menu";
import { SessionStatusFacetValue } from "@repo/app/agents/lib/session-status-filters";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { DesktopAppCoreMode } from "../../../shared-agent-sessions/desktop-app-core-mode";
import { SessionsView } from "../SessionsView";
import { sessionsListRoute } from "./fixtures/sessions-remembered-store";
import { V1_SUMMARY_BAND_SELECTOR } from "./fixtures/summary-band-selector";

const { hooks, viewReadyOverride } = vi.hoisted(() => ({
  hooks: {
    useAgentSessionAnalytics: vi.fn(),
    useAgentSessionsPageData: vi.fn(),
    useAgentSessionUsage: vi.fn(),
    useLocalAgentSessionUsage: vi.fn(),
    useIngestProgress: vi.fn(),
    useSharedDateRange: vi.fn(),
    useSearchParamsValue: vi.fn(),
  },
  viewReadyOverride: { value: null as boolean | null },
}));

vi.mock("@repo/app/agents/hooks/use-agent-sessions", () => ({
  useAgentSessionAnalytics: hooks.useAgentSessionAnalytics,
  useAgentSessionsPageData: hooks.useAgentSessionsPageData,
  useAgentSessionUsage: hooks.useAgentSessionUsage,
  useCancelAgentSessionsPageData: () => () => undefined,
}));

vi.mock("../use-local-agent-session-usage", () => ({
  useLocalAgentSessionUsage: hooks.useLocalAgentSessionUsage,
}));

vi.mock("../../../hooks/use-ingest-progress", () => ({
  useIngestProgress: hooks.useIngestProgress,
}));

vi.mock("../../../hooks/use-file-access-blocks", () => ({
  useFileAccessBlocks: () => [],
}));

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
      if (viewReadyOverride.value === null) {
        return state;
      }
      return { ...state, isViewReady: viewReadyOverride.value };
    },
  };
});

vi.mock("@repo/app/shared/hooks/use-shared-date-range", () => ({
  useSharedDateRange: hooks.useSharedDateRange,
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({
    back: vi.fn(),
    navigate: vi.fn(),
    refresh: vi.fn(),
    replace: vi.fn(),
  }),
}));

vi.mock("@repo/navigation/use-path", () => ({ usePath: () => "/sessions" }));

vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: hooks.useSearchParamsValue,
}));

vi.mock("../agent-coaching-tips", () => ({
  AgentCoachingTips: () => <div data-testid="agent-coaching-tips" />,
}));

vi.mock("../../../shared-agent-sessions/desktop-app-core-provider", () => ({
  useDesktopAppCoreMode: () => DesktopAppCoreMode.Cloud,
  useDesktopLocalReadReason: () => undefined,
}));

vi.mock("../../../shared-agent-sessions/desktop-auth-provider", () => ({
  useDesktopAuth: () => ({
    state: { status: DesktopAuthStatus.Authenticated },
    beginSignIn: vi.fn().mockResolvedValue({ ok: true }),
    cancelSignIn: vi.fn().mockResolvedValue(undefined),
    signOut: vi.fn().mockResolvedValue(undefined),
  }),
}));

const USAGE = createAgentSessionUsageSummaryFixture(
  AgentSessionViewerScope.Organization,
  {
    totalSessions: 50,
    totalInputTokens: 1000,
    totalOutputTokens: 250,
    earliestSessionAt: "2026-07-01T00:00:00.000Z",
    latestSessionAt: "2026-07-02T00:00:00.000Z",
  }
);

function renderSessionsView(enabledFlags: readonly string[] = [], search = "") {
  return render(
    <SessionsToolbarMountHarness enabledFlags={enabledFlags}>
      {sessionsListRoute(search)(<SessionsView />)}
    </SessionsToolbarMountHarness>
  );
}

/**
 * Opens a Radix DROPDOWN (the Options control, and the Filter panel's Add
 * filter). Radix opens these on pointerdown rather than click, and their
 * content is a `menu`.
 */
function openMenu(
  name: string,
  scope: Pick<typeof screen, "getByRole"> = screen
): HTMLElement {
  fireEvent.pointerDown(scope.getByRole("button", { name }), {
    button: 0,
    ctrlKey: false,
  });
  return screen.getByRole("menu");
}

/**
 * Opens the REAL Filter popover, then its Add filter menu, where the facet rows
 * sit since ISS-14519. The Filter trigger is a Radix popover, which opens on
 * click; its panel is a dialog named for the trigger.
 */
function openFilterFieldMenu(): HTMLElement {
  fireEvent.click(
    screen.getByRole("button", { name: SESSIONS_TOOLBAR_FILTER_BUTTON })
  );
  return openMenu(
    TABLE_FILTER_DEFAULT_LABELS.addFilter,
    within(screen.getByRole("dialog", { name: SESSIONS_TOOLBAR_FILTER_BUTTON }))
  );
}

function lastSessionsRequest(): { statuses?: readonly string[] } | undefined {
  const calls = hooks.useAgentSessionsPageData.mock.calls;
  return calls.at(-1)?.[0] as { statuses?: readonly string[] } | undefined;
}

const STATUS_CHIP_TEXT = /^Status: \S+$/;

function statusChipLabel(status: SessionStatusFacetValue): string {
  return `Status: ${sessionStatusWord(status)}`;
}

function sessionStatusWord(status: SessionStatusFacetValue): string {
  return artifactStatusLabel(sessionStatusView("status-word", status));
}

function statusChipLabels(): string[] {
  return [...document.querySelectorAll("*")]
    .filter((node) => node.children.length === 0)
    .map((node) => node.textContent?.trim() ?? "")
    .filter((text) => STATUS_CHIP_TEXT.test(text));
}

const STATUS_FACET_ROW_NAME = /^Status\d*$/;

function openStatusSubmenu(): {
  facetRowName: string;
  optionNames: string[];
} {
  const filterMenu = openFilterFieldMenu();
  const facetRow = within(filterMenu).getByRole("menuitem", {
    name: STATUS_FACET_ROW_NAME,
  });
  const facetRowName = facetRow.textContent?.trim() ?? "";
  fireEvent.keyDown(facetRow, { key: "ArrowRight" });
  const submenu = screen.getAllByRole("menu").at(-1) as HTMLElement;
  return {
    facetRowName,
    optionNames: within(submenu)
      .getAllByRole("menuitem")
      .map((option) => option.textContent?.trim() ?? ""),
  };
}

const summaryBand = () =>
  document.querySelector<HTMLElement>(
    `${V1_SUMMARY_BAND_SELECTOR}, [data-testid="${GRID_TABLE_METRIC_BAND_TEST_ID}"]`
  );

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  viewReadyOverride.value = null;
  hooks.useSharedDateRange.mockReturnValue({
    dateRange: "7d",
    setDateRange: vi.fn(),
  });
  hooks.useSearchParamsValue.mockReturnValue(new URLSearchParams());
  hooks.useAgentSessionsPageData.mockReturnValue({
    data: {
      list: {
        items: [{ id: "session-1" }],
        total: 50,
        readSource: ReadSource.Cloud,
      },
      usage: USAGE,
    },
    isFetching: false,
    isPlaceholderData: false,
    isLoading: false,
    isError: false,
  });
  hooks.useAgentSessionUsage.mockReturnValue({
    data: USAGE,
    isFetching: false,
    isPlaceholderData: false,
    isError: false,
  });
  hooks.useAgentSessionAnalytics.mockReturnValue({
    data: { byRepository: [] },
  });
  hooks.useLocalAgentSessionUsage.mockReturnValue({
    data: undefined,
    isError: false,
  });
  hooks.useIngestProgress.mockReturnValue(null);
});

afterEach(cleanup);

const TOOLBAR_MENU_TEST_TIMEOUT_MS = 30_000;

describe("PRD-721 AC-5 — Desktop Sessions mounts the real toolbar", {
  timeout: TOOLBAR_MENU_TEST_TIMEOUT_MS,
}, () => {
  it("renders the real toolbar's own controls, not a stand-in's test id", () => {
    renderSessionsView();

    expect(
      screen.getByRole("button", { name: SESSIONS_TOOLBAR_OPTIONS_BUTTON })
    ).toBeDefined();
    const filterMenu = openFilterFieldMenu();
    for (const group of SESSIONS_TOOLBAR_FACET_GROUPS) {
      expect(
        within(filterMenu).getByRole("menuitem", { name: group })
      ).toBeDefined();
    }
  });

  it("offers the export row only once the saved-view restore gate has opened", () => {
    viewReadyOverride.value = false;
    renderSessionsView();

    expect(
      within(openMenu(SESSIONS_TOOLBAR_OPTIONS_BUTTON)).queryByRole(
        "menuitem",
        {
          name: SESSIONS_EXPORT_CSV_LABEL,
        }
      )
    ).toBeNull();
    cleanup();

    viewReadyOverride.value = true;
    renderSessionsView();
    expect(
      within(openMenu(SESSIONS_TOOLBAR_OPTIONS_BUTTON)).getByRole("menuitem", {
        name: SESSIONS_EXPORT_CSV_LABEL,
      })
    ).toBeDefined();
  });

  it("refuses a retired status restored from the hash — no option, no request value, no chip (ISS-10629)", () => {
    hooks.useSearchParamsValue.mockReturnValue(
      new URLSearchParams([
        ["status", "waiting"],
        ["status", SESSION_STATUS.ACTIVE],
        ["status", "stale"],
        ["status", "unknown"],
      ])
    );
    renderSessionsView(
      [],
      `status=waiting&status=${SESSION_STATUS.ACTIVE}&status=stale&status=unknown`
    );

    expect(lastSessionsRequest()?.statuses).toEqual([SESSION_STATUS.ACTIVE]);

    expect(statusChipLabels()).toEqual([
      statusChipLabel(SessionStatusFacetValue.Active),
    ]);

    const status = openStatusSubmenu();
    expect(status.facetRowName).toBe("Status1");
    expect(status.optionNames).toEqual([
      sessionStatusWord(SessionStatusFacetValue.Active),
      sessionStatusWord(SessionStatusFacetValue.Inactive),
      sessionStatusWord(SessionStatusFacetValue.Error),
    ]);
  });

  it("hides every summary card from the real menu and drops the empty band with them", () => {
    const { container } = renderSessionsView();

    expect(
      container.querySelectorAll('[data-slot="card"]').length
    ).toBeGreaterThan(0);
    expect(summaryBand()).not.toBeNull();

    const menu = openMenu(SESSIONS_TOOLBAR_OPTIONS_BUTTON);
    for (const label of SESSIONS_TOOLBAR_SUMMARY_CARD_LABELS) {
      fireEvent.click(sessionsToolbarOptionsRow(menu, label));
    }

    expect(container.querySelectorAll('[data-slot="card"]')).toHaveLength(0);
    expect(summaryBand()).toBeNull();
  });
});
