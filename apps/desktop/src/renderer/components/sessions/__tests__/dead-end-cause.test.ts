import { SessionDetailErrorKind } from "@repo/app/agents/components/detail/agent-session-detail-states";
import { describe, expect, it } from "vitest";
import {
  DeadEndFlowReason,
  DeadEndFlowState,
  DeadEndFlowTreatment,
} from "../../../../shared/dead-end-telemetry-contract";
import {
  resolveSessionDetailDeadEnd,
  resolveSessionsListDeadEnd,
  type SessionsListDeadEndInputs,
} from "../dead-end-cause";

const SERVING_LIST: SessionsListDeadEndInputs = {
  isTableLoading: false,
  hasRenderableData: true,
  hasLoadingLabel: false,
  stallPhase: "none",
  visibleRowCount: 25,
  emptySignals: { isUnavailable: false, hasActiveFilters: false },
  isSyncing: false,
  httpStatus: null,
};

const BLOCKING_LOAD: SessionsListDeadEndInputs = {
  ...SERVING_LIST,
  isTableLoading: true,
  hasRenderableData: false,
  visibleRowCount: 0,
};

const SETTLED_EMPTY: SessionsListDeadEndInputs = {
  ...SERVING_LIST,
  hasRenderableData: false,
  visibleRowCount: 0,
};

describe("resolveSessionsListDeadEnd", () => {
  it("reports nothing while the list is serving rows", () => {
    expect(resolveSessionsListDeadEnd(SERVING_LIST)).toBeNull();
  });

  it("reports nothing for the first seconds of a normal load", () => {
    expect(resolveSessionsListDeadEnd(BLOCKING_LOAD)).toBeNull();
  });

  it("reports nothing while a keep-previous refetch label is up", () => {
    expect(
      resolveSessionsListDeadEnd({
        ...SETTLED_EMPTY,
        hasLoadingLabel: true,
        emptySignals: { isUnavailable: true, hasActiveFilters: false },
      })
    ).toBeNull();
  });

  it("reports both stall phases as loading with no retry offered, never as a failure", () => {
    const soft = resolveSessionsListDeadEnd({
      ...BLOCKING_LOAD,
      stallPhase: "soft",
    });
    const hard = resolveSessionsListDeadEnd({
      ...BLOCKING_LOAD,
      stallPhase: "hard",
    });

    for (const cause of [soft, hard]) {
      expect(cause).toMatchObject({
        treatment: DeadEndFlowTreatment.SessionsListStalled,
        state: DeadEndFlowState.Loading,
        reason: DeadEndFlowReason.LoadingThresholdExceeded,
        retryOffered: false,
      });
    }

    expect(hard).toEqual(soft);
    expect(hard?.treatment).not.toBe(
      DeadEndFlowTreatment.SessionsListUnavailable
    );
  });

  it("splits a source still coming up from a read that failed", () => {
    const unavailable = {
      ...SETTLED_EMPTY,
      emptySignals: { isUnavailable: true, hasActiveFilters: false },
    };
    expect(
      resolveSessionsListDeadEnd({ ...unavailable, isSyncing: true })
    ).toMatchObject({
      state: DeadEndFlowState.Unavailable,
      reason: DeadEndFlowReason.NotYetSynced,
      retryOffered: false,
    });
    expect(
      resolveSessionsListDeadEnd({ ...unavailable, isSyncing: false })
    ).toMatchObject({
      state: DeadEndFlowState.Unavailable,
      reason: DeadEndFlowReason.FetchFailed,
      retryOffered: true,
    });
  });

  it("reports a permission refusal on the list the same way the detail does", () => {
    const failedRead: SessionsListDeadEndInputs = {
      ...SETTLED_EMPTY,
      emptySignals: { isUnavailable: true, hasActiveFilters: false },
      isSyncing: false,
    };

    for (const httpStatus of [401, 403]) {
      const listCause = resolveSessionsListDeadEnd({
        ...failedRead,
        httpStatus,
      });
      const detailCause = resolveSessionDetailDeadEnd({
        errorKind: SessionDetailErrorKind.ProviderError,
        hasSession: false,
        httpStatus,
        isError: true,
        isLoading: false,
        stallPhase: "none",
      });
      expect(listCause).toMatchObject({
        state: DeadEndFlowState.Unavailable,
        reason: DeadEndFlowReason.PermissionDenied,
        httpStatus,
      });
      expect(listCause?.reason).toBe(detailCause?.reason);
      expect(listCause?.httpStatus).toBe(detailCause?.httpStatus);
    }

    expect(
      resolveSessionsListDeadEnd({ ...failedRead, httpStatus: 503 })
    ).toMatchObject({
      reason: DeadEndFlowReason.FetchFailed,
      httpStatus: 503,
    });
    const noResponse = resolveSessionsListDeadEnd(failedRead);
    expect(noResponse).toMatchObject({ reason: DeadEndFlowReason.FetchFailed });
    expect(noResponse && "httpStatus" in noResponse).toBe(false);
  });

  it("never attaches a status to a source that is still syncing", () => {
    const syncing = resolveSessionsListDeadEnd({
      ...SETTLED_EMPTY,
      emptySignals: { isUnavailable: true, hasActiveFilters: false },
      httpStatus: 403,
      isSyncing: true,
    });

    expect(syncing).toMatchObject({ reason: DeadEndFlowReason.NotYetSynced });
    expect(syncing && "httpStatus" in syncing).toBe(false);
  });

  it("splits a filtered-away scope from a genuinely empty one", () => {
    expect(
      resolveSessionsListDeadEnd({
        ...SETTLED_EMPTY,
        emptySignals: { isUnavailable: false, hasActiveFilters: true },
      })
    ).toMatchObject({
      state: DeadEndFlowState.NotApplicable,
      reason: DeadEndFlowReason.FilteredOut,
    });
    expect(resolveSessionsListDeadEnd(SETTLED_EMPTY)).toMatchObject({
      state: DeadEndFlowState.TrueZero,
      reason: DeadEndFlowReason.Absent,
    });
  });

  it("never reclassifies a failed read as an empty scope", () => {
    expect(
      resolveSessionsListDeadEnd({
        ...SETTLED_EMPTY,
        emptySignals: { isUnavailable: true, hasActiveFilters: true },
      })
    ).toMatchObject({ state: DeadEndFlowState.Unavailable });
  });
});

describe("resolveSessionDetailDeadEnd", () => {
  const LOADED = {
    isLoading: false,
    isError: false,
    hasSession: true,
    errorKind: undefined,
    httpStatus: null,
    stallPhase: "none" as const,
  };

  it("reports nothing for a loaded session", () => {
    expect(resolveSessionDetailDeadEnd(LOADED)).toBeNull();
  });

  it("reports nothing for a load that has not run long", () => {
    expect(
      resolveSessionDetailDeadEnd({
        ...LOADED,
        hasSession: false,
        isLoading: true,
      })
    ).toBeNull();
  });

  it("reports a stalled load as loading, not as a failure", () => {
    expect(
      resolveSessionDetailDeadEnd({
        ...LOADED,
        hasSession: false,
        isLoading: true,
        stallPhase: "soft",
      })
    ).toMatchObject({
      treatment: DeadEndFlowTreatment.SessionDetailStalled,
      state: DeadEndFlowState.Loading,
      reason: DeadEndFlowReason.LoadingThresholdExceeded,
    });
  });

  it("splits an established 404 from a settled read that established nothing", () => {
    const notFound = resolveSessionDetailDeadEnd({
      ...LOADED,
      hasSession: false,
      isError: true,
      errorKind: SessionDetailErrorKind.NotPresent,
      httpStatus: 404,
    });
    const settledEmpty = resolveSessionDetailDeadEnd({
      ...LOADED,
      hasSession: false,
    });

    expect(notFound?.treatment).toBe(settledEmpty?.treatment);
    expect(notFound).toMatchObject({
      state: DeadEndFlowState.TrueZero,
      reason: DeadEndFlowReason.Absent,
      httpStatus: 404,
    });
    expect(settledEmpty).toMatchObject({
      state: DeadEndFlowState.Unknown,
      reason: DeadEndFlowReason.Unclassified,
    });
    expect(settledEmpty?.state).not.toBe(notFound?.state);
  });

  it("splits a permission refusal from a generic fetch failure", () => {
    for (const httpStatus of [401, 403]) {
      expect(
        resolveSessionDetailDeadEnd({
          ...LOADED,
          hasSession: false,
          isError: true,
          errorKind: SessionDetailErrorKind.ProviderError,
          httpStatus,
        })
      ).toMatchObject({
        state: DeadEndFlowState.Unavailable,
        reason: DeadEndFlowReason.PermissionDenied,
        httpStatus,
      });
    }
    expect(
      resolveSessionDetailDeadEnd({
        ...LOADED,
        hasSession: false,
        isError: true,
        errorKind: SessionDetailErrorKind.ProviderError,
        httpStatus: 500,
      })
    ).toMatchObject({
      state: DeadEndFlowState.Unavailable,
      reason: DeadEndFlowReason.FetchFailed,
      httpStatus: 500,
    });
  });

  it("omits the status entirely when no response carried one", () => {
    const cause = resolveSessionDetailDeadEnd({
      ...LOADED,
      hasSession: false,
      isError: true,
      errorKind: SessionDetailErrorKind.ProviderError,
      httpStatus: null,
    });

    expect(cause).toMatchObject({ reason: DeadEndFlowReason.FetchFailed });
    expect(cause && "httpStatus" in cause).toBe(false);
  });

  it("states that the detail offers no way out", () => {
    expect(
      resolveSessionDetailDeadEnd({
        ...LOADED,
        hasSession: false,
        isError: true,
        errorKind: SessionDetailErrorKind.NotPresent,
        httpStatus: 404,
      })?.retryOffered
    ).toBe(false);
  });
});

describe("the five states across both Sessions surfaces", () => {
  it("are produced by five distinct branches, not folded into fewer", () => {
    const produced = [
      resolveSessionsListDeadEnd({ ...BLOCKING_LOAD, stallPhase: "soft" }),
      resolveSessionsListDeadEnd({
        ...SETTLED_EMPTY,
        emptySignals: { isUnavailable: true, hasActiveFilters: false },
      }),
      resolveSessionsListDeadEnd({
        ...SETTLED_EMPTY,
        emptySignals: { isUnavailable: false, hasActiveFilters: true },
      }),
      resolveSessionDetailDeadEnd({
        errorKind: undefined,
        hasSession: false,
        httpStatus: null,
        isError: false,
        isLoading: false,
        stallPhase: "none",
      }),
      resolveSessionsListDeadEnd(SETTLED_EMPTY),
    ].map((cause) => cause?.state);

    expect(produced).toEqual([
      DeadEndFlowState.Loading,
      DeadEndFlowState.Unavailable,
      DeadEndFlowState.NotApplicable,
      DeadEndFlowState.Unknown,
      DeadEndFlowState.TrueZero,
    ]);
    expect(new Set(produced).size).toBe(5);
  });
});
