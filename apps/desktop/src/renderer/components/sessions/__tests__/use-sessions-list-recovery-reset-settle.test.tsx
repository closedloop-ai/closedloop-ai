import { act, render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSessionsListRecovery } from "../use-sessions-list-recovery";

function renderRecovery(
  initialFetching: boolean,
  options: { isListScopeDefault?: boolean } = {}
) {
  const replaceListParams = vi.fn();
  const setFacetFilters = vi.fn(() => true);
  const setDateRange = vi.fn();
  const cancelPageDataRead = vi.fn();
  const refetchPageData = vi.fn(() => Promise.resolve());
  const isListScopeDefault = options.isListScopeDefault ?? false;
  let clearAndReload: () => Promise<void> = () => Promise.resolve();
  let retry: () => Promise<unknown> = () => Promise.resolve();

  function Harness({ isPageDataFetching }: { isPageDataFetching: boolean }) {
    const recovery = useSessionsListRecovery({
      cancelPageDataRead,
      isBlockingLoad: false,
      isListScopeDefault,
      isPageDataFetching,
      recheckLocalSource: () => undefined,
      refetchPageData,
      replaceListParams,
      searchParam: "search",
      setDateRange,
      setFacetFilters,
    });
    clearAndReload = recovery.handleClearFiltersAndReload;
    retry = recovery.handleRetry;
    return null;
  }

  const view = render(<Harness isPageDataFetching={initialFetching} />);
  return {
    cancelPageDataRead,
    clearAndReload: () => clearAndReload(),
    refetchPageData,
    replaceListParams,
    retry: () => retry(),
    setFetching: (isPageDataFetching: boolean) => {
      view.rerender(<Harness isPageDataFetching={isPageDataFetching} />);
    },
  };
}

function settleState(promise: Promise<void>) {
  const state = { settled: false };
  promise
    .then(() => {
      state.settled = true;
    })
    .catch(() => undefined);
  return state;
}

describe("useSessionsListRecovery reset settle (ISS-7249)", () => {
  it("waits for the read the reset kicked off, rather than resolving on the click", async () => {
    const { clearAndReload, setFetching, replaceListParams } =
      renderRecovery(false);

    let reset: Promise<void> = Promise.resolve();
    act(() => {
      reset = clearAndReload();
    });
    const state = settleState(reset);
    expect(replaceListParams).toHaveBeenCalled();

    await act(async () => {
      setFetching(true);
      await Promise.resolve();
    });
    expect(state.settled).toBe(false);

    await act(async () => {
      setFetching(false);
      await Promise.resolve();
    });
    expect(state.settled).toBe(true);
  });

  it("settles a reset whose read answered from cache, so the attempt is never stranded", async () => {
    const { clearAndReload, setFetching } = renderRecovery(false);

    let reset: Promise<void> = Promise.resolve();
    act(() => {
      reset = clearAndReload();
    });
    const state = settleState(reset);

    await act(async () => {
      setFetching(false);
      await Promise.resolve();
    });
    await act(async () => {
      setFetching(false);
      await Promise.resolve();
    });
    expect(state.settled).toBe(true);
  });

  it("settles a superseded reset when the later one settles", async () => {
    const { clearAndReload, setFetching } = renderRecovery(false);

    let first: Promise<void> = Promise.resolve();
    let second: Promise<void> = Promise.resolve();
    act(() => {
      first = clearAndReload();
    });
    act(() => {
      second = clearAndReload();
    });
    const firstState = settleState(first);
    const secondState = settleState(second);

    await act(async () => {
      setFetching(true);
      await Promise.resolve();
    });
    expect(firstState.settled).toBe(false);

    await act(async () => {
      setFetching(false);
      await Promise.resolve();
    });
    expect(secondState.settled).toBe(true);
    expect(firstState.settled).toBe(true);
  });

  it("reloads and settles when the scope was already clean and no key can change", async () => {
    const { clearAndReload, refetchPageData, cancelPageDataRead } =
      renderRecovery(false, { isListScopeDefault: true });

    let reset: Promise<void> = Promise.resolve();
    act(() => {
      reset = clearAndReload();
    });
    const state = settleState(reset);
    expect(refetchPageData).toHaveBeenCalledTimes(1);
    expect(cancelPageDataRead).toHaveBeenCalledTimes(1);

    await act(async () => {
      await Promise.resolve();
    });
    expect(state.settled).toBe(true);
  });

  it("does not refetch the pre-clear key when there are filters to escape", () => {
    const { clearAndReload, refetchPageData } = renderRecovery(false, {
      isListScopeDefault: false,
    });

    let reset: Promise<void> = Promise.resolve();
    act(() => {
      reset = clearAndReload();
    });
    const state = settleState(reset);

    expect(refetchPageData).not.toHaveBeenCalled();
    expect(state.settled).toBe(false);
  });

  it("does not cancel or duplicate a pending read when Retry is invoked", async () => {
    const { retry, cancelPageDataRead, refetchPageData } = renderRecovery(true);
    await act(async () => {
      await retry();
    });
    expect(cancelPageDataRead).not.toHaveBeenCalled();
    expect(refetchPageData).not.toHaveBeenCalled();
  });
});
