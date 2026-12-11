import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  resolveSessionSummaryDeltas,
  sessionSummaryScopeKey,
  useSessionComparisonSuppressed,
} from "../sessions-summary-comparison";

type SuppressedProps = Parameters<typeof useSessionComparisonSuppressed>[0];

const SETTLED_READ: SuppressedProps["read"] = {
  isPending: false,
  isLoading: false,
  isError: false,
  isPlaceholderData: false,
  isFetching: false,
};

const USAGE_WITH_COMPARISON = {
  comparison: {
    priorStartDate: "2026-06-14T00:00:00.000Z",
    priorEndDate: "2026-07-13T23:59:59.999Z",
    deltas: { sessions: 25 },
  },
} as Parameters<typeof resolveSessionSummaryDeltas>[0]["usage"];

describe("resolveSessionSummaryDeltas", () => {
  it("maps the producer's percentages onto the cards when the surface compares", () => {
    const deltas = resolveSessionSummaryDeltas({
      dateRange: "30d",
      suppressed: false,
      usage: USAGE_WITH_COMPARISON,
    });

    expect(deltas?.sessions?.delta).toBe(25);
    expect(deltas?.tokens).toBeUndefined();
  });

  it("grades nothing while the host reports the comparison suppressed", () => {
    const deltas = resolveSessionSummaryDeltas({
      dateRange: "30d",
      suppressed: true,
      usage: USAGE_WITH_COMPARISON,
    });

    expect(deltas).toBeDefined();
    expect(deltas?.sessions).toBeUndefined();
  });

  it("grades nothing when the usage half produced no summary", () => {
    const deltas = resolveSessionSummaryDeltas({
      dateRange: "30d",
      suppressed: false,
      usage: undefined,
    });

    expect(deltas).toBeDefined();
    expect(deltas?.sessions).toBeUndefined();
  });

  it("nulls the caption for a range with no prior period", () => {
    const deltas = resolveSessionSummaryDeltas({
      dateRange: "all",
      suppressed: false,
      usage: USAGE_WITH_COMPARISON,
    });

    expect(deltas?.label).toBeNull();
    expect(deltas?.sessions).toBeUndefined();
  });
});

describe("sessionSummaryScopeKey", () => {
  it("is unchanged by pagination and sort", () => {
    const base = { startDate: "2026-07-14", statuses: ["active"] };

    expect(
      sessionSummaryScopeKey({
        ...base,
        limit: 25,
        offset: 0,
      })
    ).toBe(
      sessionSummaryScopeKey({
        ...base,
        limit: 25,
        offset: 25,
        sortBy: "cost",
        sortDir: "asc",
      })
    );
  });

  it("is unchanged by the desktop-local hints the cloud usage read strips", () => {
    const base = { startDate: "2026-07-14", statuses: ["active"] };

    expect(sessionSummaryScopeKey(base)).toBe(
      sessionSummaryScopeKey({ ...base, search: "deploy", countOnly: true })
    );
  });

  it("changes when a facet or the time window changes", () => {
    const scope = { startDate: "2026-07-14", statuses: ["active"], limit: 25 };

    expect(sessionSummaryScopeKey(scope)).not.toBe(
      sessionSummaryScopeKey({ ...scope, statuses: ["inactive"] })
    );
    expect(sessionSummaryScopeKey(scope)).not.toBe(
      sessionSummaryScopeKey({ ...scope, startDate: "2026-06-14" })
    );
    expect(sessionSummaryScopeKey(scope)).not.toBe(
      sessionSummaryScopeKey({ ...scope, endDate: "2026-08-14" })
    );
  });

  it("does not depend on key insertion order", () => {
    expect(sessionSummaryScopeKey({ startDate: "a", endDate: "b" })).toBe(
      sessionSummaryScopeKey({ endDate: "b", startDate: "a" })
    );
  });
});

describe("useSessionComparisonSuppressed", () => {
  it.each([
    { state: "loading", read: { ...SETTLED_READ, isLoading: true } },
    { state: "errored", read: { ...SETTLED_READ, isError: true } },
  ])("suppresses with no coherent snapshot ($state)", ({ read }) => {
    const { result } = renderHook(() =>
      useSessionComparisonSuppressed({ read, summaryScopeKey: "scope-a" })
    );

    expect(result.current).toBe(true);
  });

  it("does not suppress a settled read", () => {
    const { result } = renderHook(() =>
      useSessionComparisonSuppressed({
        read: SETTLED_READ,
        summaryScopeKey: "scope-a",
      })
    );

    expect(result.current).toBe(false);
  });

  it("keeps the comparison across a page turn (placeholder, same scope)", () => {
    const { result, rerender } = renderHook(
      (props: SuppressedProps) => useSessionComparisonSuppressed(props),
      { initialProps: { read: SETTLED_READ, summaryScopeKey: "scope-a" } }
    );
    expect(result.current).toBe(false);

    rerender({
      read: { ...SETTLED_READ, isPlaceholderData: true, isFetching: true },
      summaryScopeKey: "scope-a",
    });

    expect(result.current).toBe(false);
  });

  it("suppresses across a facet change (placeholder, different scope)", () => {
    const { result, rerender } = renderHook(
      (props: SuppressedProps) => useSessionComparisonSuppressed(props),
      { initialProps: { read: SETTLED_READ, summaryScopeKey: "scope-a" } }
    );
    expect(result.current).toBe(false);

    rerender({
      read: { ...SETTLED_READ, isPlaceholderData: true, isFetching: true },
      summaryScopeKey: "scope-b",
    });

    expect(result.current).toBe(true);
  });

  it("compares again once the new scope has landed", () => {
    const { result, rerender } = renderHook(
      (props: SuppressedProps) => useSessionComparisonSuppressed(props),
      { initialProps: { read: SETTLED_READ, summaryScopeKey: "scope-a" } }
    );

    rerender({
      read: { ...SETTLED_READ, isPlaceholderData: true, isFetching: true },
      summaryScopeKey: "scope-b",
    });
    expect(result.current).toBe(true);

    rerender({ read: SETTLED_READ, summaryScopeKey: "scope-b" });

    expect(result.current).toBe(false);
  });

  it("holds the comparison through a same-scope background refetch", () => {
    const { result, rerender } = renderHook(
      (props: SuppressedProps) => useSessionComparisonSuppressed(props),
      { initialProps: { read: SETTLED_READ, summaryScopeKey: "scope-a" } }
    );

    rerender({
      read: { ...SETTLED_READ, isFetching: true },
      summaryScopeKey: "scope-a",
    });

    expect(result.current).toBe(false);
  });

  describe("with the honest-loading gate on", () => {
    it("still suppresses a real scope change, which the gate must not forgive", () => {
      const { result, rerender } = renderHook(
        (props: SuppressedProps) => useSessionComparisonSuppressed(props),
        {
          initialProps: {
            honestLoadingEnabled: true,
            read: SETTLED_READ,
            summaryScopeKey: "scope-a",
          },
        }
      );
      expect(result.current).toBe(false);

      rerender({
        honestLoadingEnabled: true,
        read: { ...SETTLED_READ, isPlaceholderData: true, isFetching: true },
        summaryScopeKey: "scope-b",
      });

      expect(result.current).toBe(true);
    });

    it("still suppresses a failed read", () => {
      const { result } = renderHook(() =>
        useSessionComparisonSuppressed({
          honestLoadingEnabled: true,
          read: { ...SETTLED_READ, isError: true },
          summaryScopeKey: "scope-a",
        })
      );

      expect(result.current).toBe(true);
    });

    it("holds the comparison through a same-scope refetch on the first render", () => {
      const { result } = renderHook(() =>
        useSessionComparisonSuppressed({
          honestLoadingEnabled: true,
          read: { ...SETTLED_READ, isFetching: true },
          summaryScopeKey: "scope-a",
        })
      );

      expect(result.current).toBe(false);
    });

    it("suppresses that same first render with the gate off", () => {
      const { result } = renderHook(() =>
        useSessionComparisonSuppressed({
          read: { ...SETTLED_READ, isFetching: true },
          summaryScopeKey: "scope-a",
        })
      );

      expect(result.current).toBe(true);
    });
  });
});

describe("useSessionComparisonSuppressed with a held-closed read (ISS-6382)", () => {
  it("suppresses, and does not adopt the scope of a read that never ran", () => {
    const pending = { ...SETTLED_READ, isPending: true };
    const { rerender, result } = renderHook(
      (props: SuppressedProps) => useSessionComparisonSuppressed(props),
      { initialProps: { read: pending, summaryScopeKey: "scope-a" } }
    );

    expect(result.current).toBe(true);

    rerender({ read: pending, summaryScopeKey: "scope-b" });
    expect(result.current).toBe(true);
  });
});
