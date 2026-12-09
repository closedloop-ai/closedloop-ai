import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useSessionsViewState } from "../../../agents/hooks/use-sessions-view-state";
import {
  BranchesMemoryNavigation,
  useComposedBranchView,
} from "../../../branches/hooks/__tests__/composed-branch-view";
import { FeatureFlagAdapterProvider } from "../../feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "../../feature-flags/static-feature-flag-adapter";
import { TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY } from "../../lib/feature-flags";

afterEach(() => {
  localStorage.clear();
});

const SESSIONS_KEY = "sessions:web";
const BRANCHES_KEY = "branches:web";

function ladderWrapper(enabled: boolean) {
  return ({ children }: { children: ReactNode }) => (
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({
        enabledFlags: enabled ? [TABLE_PAGE_SIZE_LADDER_FEATURE_FLAG_KEY] : [],
      })}
    >
      {children}
    </FeatureFlagAdapterProvider>
  );
}

const renderSessions = (persistKey: string, enabled = true) =>
  renderHook(() => useSessionsViewState(persistKey), {
    wrapper: ladderWrapper(enabled),
  });

const renderBranches = (persistKey: string, enabled = true) =>
  renderHook(
    () => {
      const { server, view } = useComposedBranchView(persistKey);
      return {
        dateRange: view.dateRange,
        pageSize: server.pageSize,
        setPageSize: server.setPageSize,
      };
    },
    {
      wrapper: ({ children }: { children: ReactNode }) => {
        const Ladder = ladderWrapper(enabled);
        return (
          <Ladder>
            <BranchesMemoryNavigation>{children}</BranchesMemoryNavigation>
          </Ladder>
        );
      },
    }
  );

describe("rows-per-page persistence", () => {
  it("restores a Sessions page size chosen on an earlier visit", () => {
    const first = renderSessions(SESSIONS_KEY);
    expect(first.result.current.pageSize).toBe(25);

    act(() => first.result.current.setPageSize(500));
    first.unmount();

    const second = renderSessions(SESSIONS_KEY);
    expect(second.result.current.pageSize).toBe(500);
  });

  it("restores a Branches page size chosen on an earlier visit", () => {
    const first = renderBranches(BRANCHES_KEY);
    act(() => first.result.current.setPageSize(250));
    first.unmount();

    const second = renderBranches(BRANCHES_KEY);
    expect(second.result.current.pageSize).toBe(250);
  });

  it("does not leak one surface's page size onto another", () => {
    const sessions = renderSessions(SESSIONS_KEY);
    act(() => sessions.result.current.setPageSize(500));
    sessions.unmount();

    const branches = renderBranches(BRANCHES_KEY);
    expect(branches.result.current.pageSize).toBe(25);

    act(() => branches.result.current.setPageSize(250));
    branches.unmount();

    const sessionsAgain = renderSessions(SESSIONS_KEY);
    expect(sessionsAgain.result.current.pageSize).toBe(500);
  });

  it("does not leak the web Sessions page size onto the desktop Sessions view", () => {
    const web = renderSessions(SESSIONS_KEY);
    act(() => web.result.current.setPageSize(500));
    web.unmount();

    const desktop = renderSessions("sessions:desktop");
    expect(desktop.result.current.pageSize).toBe(25);
  });

  it("degrades a corrupt persisted Sessions page size to the surface default", () => {
    localStorage.setItem(
      `sessions:saved-view:${SESSIONS_KEY}`,
      JSON.stringify({
        columnOrder: [],
        dateRange: "7d",
        hiddenColumns: [],
        pageSize: -12,
        sortDir: "desc",
        sortKey: "lastActivity",
      })
    );

    const { result } = renderSessions(SESSIONS_KEY);

    expect(result.current.pageSize).toBe(25);
    expect(result.current.dateRange).toBe("7d");
  });

  it("degrades a corrupt persisted Branches page size to the surface default", () => {
    localStorage.setItem(
      `branches:saved-view:${BRANCHES_KEY}:approved`,
      JSON.stringify({
        columnOrder: [],
        columnWidths: {},
        dateRange: "30d",
        hiddenColumns: [],
        pageSize: "lots",
        sortDir: "desc",
        sortKey: "lastActivity",
      })
    );

    const { result } = renderBranches(BRANCHES_KEY);

    expect(result.current.pageSize).toBe(25);
    expect(result.current.dateRange).toBe("30d");
  });

  it("does not make the choice durable while the ladder gate is closed", () => {
    const first = renderSessions(SESSIONS_KEY, false);
    act(() => first.result.current.setPageSize(100));
    expect(first.result.current.pageSize).toBe(100);
    first.unmount();

    const second = renderSessions(SESSIONS_KEY, false);
    expect(second.result.current.pageSize).toBe(25);
  });

  it("keeps a choice made while the gate was open rather than erasing it", () => {
    const open = renderSessions(SESSIONS_KEY);
    act(() => open.result.current.setPageSize(250));
    open.unmount();

    const closed = renderSessions(SESSIONS_KEY, false);
    act(() => closed.result.current.setDateRange("30d"));
    closed.unmount();

    const reopened = renderSessions(SESSIONS_KEY);
    expect(reopened.result.current.pageSize).toBe(250);
  });
});
