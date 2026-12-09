import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  type DashboardStateInput,
  DesktopDashboardContent,
  resolveDashboardState,
  useSessionsCountFresh,
} from "../dashboard-state";

const READY_WITH_DATA: DashboardStateInput = {
  analyticsLoaded: true,
  analyticsError: false,
  sessionsError: false,
  sessionSourceUnavailable: false,
  retrying: false,
  sessionImportActive: false,
  sessionsCountFresh: true,
  sessionsTotal: 1014,
  dateRange: "7d",
  windowSessionCount: 12,
  viewerHasSessions: true,
  syncOffHidesLocalSessions: false,
};

function input(overrides: Partial<DashboardStateInput>): DashboardStateInput {
  return { ...READY_WITH_DATA, ...overrides };
}

describe("resolveDashboardState", () => {
  it("renders the dashboard when the analytics and the session read are both good", () => {
    const state = resolveDashboardState(READY_WITH_DATA);

    expect(state).toEqual({
      loading: false,
      showError: false,
      empty: false,
      hasData: true,
      sessionsFailed: false,
      sessionsCountKnown: true,
      analyzing: false,
      sessionImportPending: false,
      content: DesktopDashboardContent.Ready,
    });
  });

  it("reports ready only on the branch that actually lays out rows", () => {
    const byBranch = {
      ready: READY_WITH_DATA,
      loading: input({ sessionsCountFresh: false, sessionsTotal: 0 }),
      error: input({ analyticsError: true }),
      empty: input({ sessionsTotal: 0 }),
      sessionsFailed: input({ sessionsError: true, sessionsTotal: 0 }),
      rangeHidden: input({ windowSessionCount: 0 }),
      // ISS-15114: sync Off hides this Mac's in-range sessions from the cloud.
      syncOff: input({
        windowSessionCount: 0,
        syncOffHidesLocalSessions: true,
      }),
    };

    const contentByBranch = Object.fromEntries(
      Object.entries(byBranch).map(([name, given]) => [
        name,
        resolveDashboardState(given).content,
      ])
    );

    expect(contentByBranch).toEqual({
      ready: DesktopDashboardContent.Ready,
      loading: DesktopDashboardContent.Loading,
      error: DesktopDashboardContent.Error,
      empty: DesktopDashboardContent.Empty,
      sessionsFailed: DesktopDashboardContent.Ready,
      rangeHidden: DesktopDashboardContent.RangeHidden,
      syncOff: DesktopDashboardContent.SyncOff,
    });
  });

  it("holds loading — never empty — until a zero comes from a fresh read", () => {
    const state = resolveDashboardState(
      input({ sessionsCountFresh: false, sessionsTotal: 0 })
    );

    expect(state.loading).toBe(true);
    expect(state.empty).toBe(false);
    expect(state.sessionsCountKnown).toBe(false);
  });

  it("reports the empty state only once the read settled AND the store is up", () => {
    const state = resolveDashboardState(input({ sessionsTotal: 0 }));

    expect(state.empty).toBe(true);
    expect(state.loading).toBe(false);
    expect(state.hasData).toBe(false);
  });

  it("treats rows in hand as proof the store is up", () => {
    const state = resolveDashboardState(input({ sessionsCountFresh: false }));

    expect(state.loading).toBe(false);
    expect(state.empty).toBe(false);
    expect(state.hasData).toBe(true);
    expect(state.sessionsCountKnown).toBe(true);
    expect(state.analyzing).toBe(false);
  });

  it("routes an unavailable local source to the localized failure, not a skeleton", () => {
    const state = resolveDashboardState(
      input({
        sessionSourceUnavailable: true,
        sessionsCountFresh: false,
        sessionsTotal: 0,
      })
    );

    expect(state.loading).toBe(false);
    expect(state.empty).toBe(false);
    expect(state.showError).toBe(false);
    expect(state.sessionsFailed).toBe(true);
  });

  it("stops the import wait when the session read fails", () => {
    const state = resolveDashboardState(
      input({
        sessionImportActive: true,
        sessionsError: true,
        sessionsCountFresh: false,
        sessionsTotal: 0,
      })
    );

    expect(state.loading).toBe(false);
    expect(state.analyzing).toBe(false);
    expect(state.sessionsFailed).toBe(true);
    expect(state.empty).toBe(false);
  });

  it("shows the whole-page error state when an insights section fails", () => {
    const state = resolveDashboardState(
      input({ analyticsError: true, sessionsTotal: 0 })
    );

    expect(state.showError).toBe(true);
    expect(state.empty).toBe(false);
    expect(state.loading).toBe(false);
  });

  it("keeps a failed session read out of the empty state without blanking the page", () => {
    const state = resolveDashboardState(
      input({ sessionsError: true, sessionsTotal: 0 })
    );

    expect(state.empty).toBe(false);
    expect(state.showError).toBe(false);
    expect(state.loading).toBe(false);
  });

  it("does not hold the skeleton waiting on a session read that already failed", () => {
    const state = resolveDashboardState(
      input({
        sessionsError: true,
        sessionsCountFresh: false,
        sessionsTotal: 0,
      })
    );

    expect(state.loading).toBe(false);
  });

  it("keeps a terminal insights error ranked above an in-progress import", () => {
    const state = resolveDashboardState(
      input({ analyticsError: true, sessionImportActive: true })
    );

    expect(state.showError).toBe(true);
    expect(state.loading).toBe(false);
  });

  it("holds loading while a retry is in flight", () => {
    const state = resolveDashboardState(
      input({ retrying: true, analyticsError: true })
    );

    expect(state.loading).toBe(true);
    expect(state.showError).toBe(false);
  });

  it("uses parsed sessions while insights sections are still resolving", () => {
    const state = resolveDashboardState(input({ analyticsLoaded: false }));

    expect(state.loading).toBe(false);
    expect(state.empty).toBe(false);
  });

  it("draws the partial dashboard over a running import once rows are in hand", () => {
    const state = resolveDashboardState(
      input({ sessionImportActive: true, sessionsTotal: 12 })
    );

    expect(state.loading).toBe(false);
    expect(state.sessionImportPending).toBe(true);
    expect(state.analyzing).toBe(true);
  });

  it("still holds loading over a running import that has produced no rows", () => {
    const state = resolveDashboardState(
      input({ sessionImportActive: true, sessionsTotal: 0 })
    );

    expect(state.loading).toBe(true);
    expect(state.empty).toBe(false);
  });

  it("names the genuine empty install once an empty import settles", () => {
    const state = resolveDashboardState(
      input({ sessionImportActive: false, sessionsTotal: 0 })
    );

    expect(state.loading).toBe(false);
    expect(state.empty).toBe(true);
  });
});

describe("useSessionsCountFresh", () => {
  it("does not trust the pre-readiness result on the render where readiness flips", () => {
    const { result, rerender } = renderHook(
      (props: {
        sessionSourceReady: boolean;
        sessionsDataLoaded: boolean;
        dataUpdatedAt: number | undefined;
      }) => useSessionsCountFresh(props),
      {
        initialProps: {
          sessionSourceReady: false,
          sessionsDataLoaded: true,
          dataUpdatedAt: 1000,
        },
      }
    );

    expect(result.current).toBe(false);

    rerender({
      sessionSourceReady: true,
      sessionsDataLoaded: true,
      dataUpdatedAt: 1000,
    });

    expect(result.current).toBe(false);

    rerender({
      sessionSourceReady: true,
      sessionsDataLoaded: true,
      dataUpdatedAt: 3500,
    });

    expect(result.current).toBe(true);
  });

  it("trusts the first read when the store was already up before it landed", () => {
    const { result, rerender } = renderHook(
      (props: {
        sessionSourceReady: boolean;
        sessionsDataLoaded: boolean;
        dataUpdatedAt: number | undefined;
      }) => useSessionsCountFresh(props),
      {
        initialProps: {
          sessionSourceReady: true,
          sessionsDataLoaded: false,
          dataUpdatedAt: 0,
        },
      }
    );

    expect(result.current).toBe(false);

    rerender({
      sessionSourceReady: true,
      sessionsDataLoaded: true,
      dataUpdatedAt: 1200,
    });

    expect(result.current).toBe(true);
  });

  it("stays unknown while the query holds no result at all", () => {
    const { result } = renderHook(() =>
      useSessionsCountFresh({
        sessionSourceReady: true,
        sessionsDataLoaded: false,
        dataUpdatedAt: undefined,
      })
    );

    expect(result.current).toBe(false);
  });
});

describe("resolveDashboardState content", () => {
  it("names a settled all-time zero on a proven-up store Empty", () => {
    const state = resolveDashboardState(input({ sessionsTotal: 0 }));

    expect(state.content).toBe(DesktopDashboardContent.Empty);
  });

  it("names a populated dashboard Ready", () => {
    const state = resolveDashboardState(READY_WITH_DATA);

    expect(state.content).toBe(DesktopDashboardContent.Ready);
  });

  it("names a still-resolving page without sessions Loading", () => {
    const state = resolveDashboardState(
      input({ analyticsLoaded: false, sessionsTotal: 0 })
    );

    expect(state.content).toBe(DesktopDashboardContent.Loading);
  });

  it("names a terminal insights failure Error", () => {
    const state = resolveDashboardState(input({ analyticsError: true }));

    expect(state.content).toBe(DesktopDashboardContent.Error);
  });

  it("names a failed session read Ready, not Empty", () => {
    const state = resolveDashboardState(
      input({ sessionsError: true, sessionsTotal: 0 })
    );

    expect(state.empty).toBe(false);
    expect(state.content).toBe(DesktopDashboardContent.Ready);
  });

  describe("when the selected range hides sessions (ISS-11927)", () => {
    it("names the page RangeHidden, not Ready with zeroed tiles", () => {
      const state = resolveDashboardState(input({ windowSessionCount: 0 }));

      expect(state.content).toBe(DesktopDashboardContent.RangeHidden);
      expect(state.empty).toBe(false);
    });

    it("never offers it on All time, where nothing is hidden", () => {
      const state = resolveDashboardState(
        input({ dateRange: "all", windowSessionCount: 0 })
      );

      expect(state.content).toBe(DesktopDashboardContent.Ready);
    });

    it("is the never-synced Empty, not RangeHidden, with no sessions at all", () => {
      const state = resolveDashboardState(
        input({ sessionsTotal: 0, windowSessionCount: 0 })
      );

      expect(state.content).toBe(DesktopDashboardContent.Empty);
    });

    it("waits for the window's own count rather than guessing", () => {
      const state = resolveDashboardState(input({ windowSessionCount: null }));

      expect(state.content).toBe(DesktopDashboardContent.Ready);
    });

    it("does not claim the range hides sessions while the import is running", () => {
      const state = resolveDashboardState(
        input({ windowSessionCount: 0, sessionImportActive: true })
      );

      expect(state.content).toBe(DesktopDashboardContent.Ready);
    });

    it("lets loading and the whole-page error outrank it", () => {
      expect(
        resolveDashboardState(input({ windowSessionCount: 0, retrying: true }))
          .content
      ).toBe(DesktopDashboardContent.Loading);
      expect(
        resolveDashboardState(
          input({ windowSessionCount: 0, analyticsError: true })
        ).content
      ).toBe(DesktopDashboardContent.Error);
    });

    it("is not offered when only someone outside the viewer scope has sessions", () => {
      const state = resolveDashboardState(
        input({ windowSessionCount: 0, viewerHasSessions: false })
      );

      expect(state.content).toBe(DesktopDashboardContent.Ready);
    });

    it("holds loading while the viewer-scoped history has not answered", () => {
      expect(
        resolveDashboardState(
          input({ windowSessionCount: 0, viewerHasSessions: null })
        ).content
      ).toBe(DesktopDashboardContent.Loading);
      expect(
        resolveDashboardState(
          input({ windowSessionCount: 3, viewerHasSessions: null })
        ).content
      ).toBe(DesktopDashboardContent.Ready);
    });
  });

  /**
   * ISS-15114: with this device's sync Off, the cloud range empty said "No
   * sessions were active in the selected date range" over a Mac holding the
   * reader's sessions for that range.
   */
  describe("when sync Off hides this Mac's in-range sessions (ISS-15114)", () => {
    const syncOff = { windowSessionCount: 0, syncOffHidesLocalSessions: true };

    it("names the page SyncOff instead of the generic range empty", () => {
      expect(resolveDashboardState(input(syncOff)).content).toBe(
        DesktopDashboardContent.SyncOff
      );
    });

    it("outranks the never-synced Empty", () => {
      expect(
        resolveDashboardState(input({ ...syncOff, sessionsTotal: 0 })).content
      ).toBe(DesktopDashboardContent.SyncOff);
    });

    it("keeps the generic range empty when no local session is hidden", () => {
      expect(
        resolveDashboardState(
          input({ windowSessionCount: 0, syncOffHidesLocalSessions: false })
        ).content
      ).toBe(DesktopDashboardContent.RangeHidden);
    });

    it("holds loading while the sync-off verdict has not answered", () => {
      expect(
        resolveDashboardState(
          input({ windowSessionCount: 0, syncOffHidesLocalSessions: null })
        ).content
      ).toBe(DesktopDashboardContent.Loading);
    });

    it("lets loading, the whole-page error and a failed session read outrank it", () => {
      expect(
        resolveDashboardState(input({ ...syncOff, retrying: true })).content
      ).toBe(DesktopDashboardContent.Loading);
      expect(
        resolveDashboardState(input({ ...syncOff, analyticsError: true }))
          .content
      ).toBe(DesktopDashboardContent.Error);
      expect(
        resolveDashboardState(input({ ...syncOff, sessionsError: true }))
          .content
      ).toBe(DesktopDashboardContent.RangeHidden);
    });
  });
});
