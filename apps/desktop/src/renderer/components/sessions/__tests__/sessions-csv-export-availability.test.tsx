import { renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { useSessionsExportItem } from "../sessions-csv-export-availability";

const FACET_QUERY = { startDate: "2026-08-01T00:00:00.000Z" };

describe("useSessionsExportItem", () => {
  it("offers the export row only when the surface is in cloud mode, signed in, and restored", () => {
    const { result } = renderHook(() =>
      useSessionsExportItem({
        facetQuery: FACET_QUERY,
        isAuthenticated: true,
        isCloudMode: true,
        isViewReady: true,
      })
    );

    expect(result.current).not.toBeNull();
  });

  it("withholds it in local mode, and when signed out, and when neither holds", () => {
    for (const [isCloudMode, isAuthenticated] of [
      [false, true],
      [true, false],
      [false, false],
    ] as const) {
      const { result } = renderHook(() =>
        useSessionsExportItem({
          facetQuery: FACET_QUERY,
          isAuthenticated,
          isCloudMode,
          isViewReady: true,
        })
      );
      expect(result.current).toBeNull();
    }
  });

  it("withholds it until the saved view has restored (whitlockk review)", () => {
    const { rerender, result } = renderHook(
      ({ isViewReady }: { isViewReady: boolean }) =>
        useSessionsExportItem({
          facetQuery: FACET_QUERY,
          isAuthenticated: true,
          isCloudMode: true,
          isViewReady,
        }),
      { initialProps: { isViewReady: false } }
    );

    expect(result.current).toBeNull();

    rerender({ isViewReady: true });
    expect(result.current).not.toBeNull();
  });
});
