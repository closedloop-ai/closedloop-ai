import { describe, expect, it } from "vitest";
import {
  getSessionsTableLoadingLabel,
  isSessionsReadInitiallyLoading,
  SESSIONS_LIST_LOADING_LABEL,
  SESSIONS_LIST_SEARCHING_LABEL,
} from "../sessions-list-loading-labels";

describe("isSessionsReadInitiallyLoading (ISS-6382)", () => {
  it("reports loading while the restore gate holds, whatever the query says", () => {
    expect(
      isSessionsReadInitiallyLoading({
        isViewReady: false,
        isListLoading: false,
      })
    ).toBe(true);
  });

  it("reports loading for a first fetch in flight on a ready view", () => {
    expect(
      isSessionsReadInitiallyLoading({ isViewReady: true, isListLoading: true })
    ).toBe(true);
  });

  it("does NOT report loading for a read disabled by an unavailable source", () => {
    expect(
      isSessionsReadInitiallyLoading({
        isViewReady: true,
        isListLoading: false,
      })
    ).toBe(false);
  });
});

describe("getSessionsTableLoadingLabel (ISS-9106)", () => {
  const SETTLED = {
    hasData: false,
    isInitialLoading: false,
    isRefreshingWithPreviousData: false,
    isSourceStarting: false,
    search: undefined,
  };

  it("has no label for a settled read", () => {
    expect(getSessionsTableLoadingLabel(SETTLED)).toBeUndefined();
  });

  it("labels a first fetch that has nothing to fall back on", () => {
    expect(
      getSessionsTableLoadingLabel({ ...SETTLED, isInitialLoading: true })
    ).toBe(SESSIONS_LIST_LOADING_LABEL);
  });

  it("labels a source that is still coming up, with no fetch running", () => {
    expect(
      getSessionsTableLoadingLabel({ ...SETTLED, isSourceStarting: true })
    ).toBe(SESSIONS_LIST_LOADING_LABEL);
  });

  it("says SEARCHING when a term is narrowing that read", () => {
    expect(
      getSessionsTableLoadingLabel({
        ...SETTLED,
        isInitialLoading: true,
        search: "fix/parity",
      })
    ).toBe(SESSIONS_LIST_SEARCHING_LABEL);
  });

  it("stays silent once there are rows, however the read got there", () => {
    expect(
      getSessionsTableLoadingLabel({
        ...SETTLED,
        hasData: true,
        isInitialLoading: true,
        isSourceStarting: true,
      })
    ).toBeUndefined();
  });

  it("labels a keep-previous refetch even though the rows are still up", () => {
    expect(
      getSessionsTableLoadingLabel({
        ...SETTLED,
        hasData: true,
        isRefreshingWithPreviousData: true,
      })
    ).toBe(SESSIONS_LIST_LOADING_LABEL);
  });
});
