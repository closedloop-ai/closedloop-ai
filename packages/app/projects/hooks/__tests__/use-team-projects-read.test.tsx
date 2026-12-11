import { ProjectStatus } from "@repo/api/src/types/project";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { DATE_RANGES } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { useTeamProjectsRead } from "../use-team-projects-read";

const useProjectsByTeam = vi.hoisted(() => vi.fn());
const identity = vi.hoisted(() => ({ settled: true }));

vi.mock("../use-projects", () => ({ useProjectsByTeam }));
vi.mock(
  "../../../shared/hooks/use-table-view-storage-key",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("../../../shared/hooks/use-table-view-storage-key")
      >();
    return {
      ...original,
      useTableViewStorageKey: (
        ...args: Parameters<typeof original.useTableViewStorageKey>
      ) => ({
        ...original.useTableViewStorageKey(...args),
        authSettled: identity.settled,
      }),
    };
  }
);

const TEAM_ID = "team-1";
const ALL_TIME = DATE_RANGES[4];
const LAST_30_DAYS = DATE_RANGES[1];

function wrapper({ children }: { children: ReactNode }) {
  const nav = createMemoryNavigation({ orgSlug: "test-org" });
  return (
    <NavigationProvider adapter={nav.adapter}>{children}</NavigationProvider>
  );
}

beforeEach(() => {
  identity.settled = true;
  useProjectsByTeam.mockReset();
  useProjectsByTeam.mockReturnValue({ data: [] });
});

function lastFilters() {
  return useProjectsByTeam.mock.lastCall?.[2];
}

describe("useTeamProjectsRead (ISS-14412)", () => {
  it("reads the active list within the last 7 days by default", () => {
    const { result } = renderHook(() => useTeamProjectsRead(TEAM_ID, false), {
      wrapper,
    });

    expect(result.current.dateRange?.range).toBe(DATE_RANGES[0].value);
    expect(lastFilters()).toEqual({
      excludeStatus: [ProjectStatus.Archived],
      recencyDays: 7,
    });
  });

  it("re-reads within the window the toggle picks, and with none for All time", () => {
    const { result } = renderHook(() => useTeamProjectsRead(TEAM_ID, false), {
      wrapper,
    });

    act(() => result.current.dateRange?.setRange(LAST_30_DAYS.value));
    expect(lastFilters()).toEqual({
      excludeStatus: [ProjectStatus.Archived],
      recencyDays: 30,
    });

    act(() => result.current.dateRange?.setRange(ALL_TIME.value));
    expect(lastFilters()).toEqual({ excludeStatus: [ProjectStatus.Archived] });
  });

  it("reads every archived project and carries no window", () => {
    const { result } = renderHook(() => useTeamProjectsRead(TEAM_ID, true), {
      wrapper,
    });

    expect(result.current.dateRange).toBeUndefined();
    expect(lastFilters()).toEqual({ status: [ProjectStatus.Archived] });
  });

  it("holds the read until the remembered range is readable", () => {
    identity.settled = false;
    const { result } = renderHook(() => useTeamProjectsRead(TEAM_ID, false), {
      wrapper,
    });

    expect(useProjectsByTeam.mock.lastCall?.[1]).toEqual({ enabled: false });
    expect(result.current.isInitialLoading).toBe(true);
  });

  it("fits owner filters to the unwindowed active list while a window applies", () => {
    const roster = [{ id: "unwindowed" }];
    useProjectsByTeam.mockImplementation((_team, _options, filters) =>
      filters?.recencyDays === undefined ? { data: roster } : { data: [] }
    );
    const { result } = renderHook(() => useTeamProjectsRead(TEAM_ID, false), {
      wrapper,
    });

    expect(useProjectsByTeam).toHaveBeenCalledWith(
      TEAM_ID,
      { enabled: true },
      { excludeStatus: [ProjectStatus.Archived] }
    );
    expect(result.current.ownerRoster).toBe(roster);
  });

  it("reports a window change on a loaded list as a re-read, not a first load", () => {
    const { rerender, result } = renderHook(
      () => useTeamProjectsRead(TEAM_ID, false),
      { wrapper }
    );
    useProjectsByTeam.mockReturnValue({ data: undefined, isLoading: true });
    rerender();

    expect(result.current.isRereading).toBe(true);
    expect(result.current.isInitialLoading).toBe(false);
  });
});
