import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { useSessionsListRecovery } from "../use-sessions-list-recovery";

const SEARCH_PARAM = "search";

function renderRecovery() {
  const replaceListParams = vi.fn();
  let clearFilters: () => void = () => undefined;

  function Harness() {
    const recovery = useSessionsListRecovery({
      cancelPageDataRead: vi.fn(),
      isBlockingLoad: false,
      isListScopeDefault: false,
      isPageDataFetching: false,
      recheckLocalSource: () => undefined,
      refetchPageData: () => Promise.resolve(),
      replaceListParams,
      searchParam: SEARCH_PARAM,
      setDateRange: vi.fn(),
      setFacetFilters: vi.fn(() => true),
    });
    clearFilters = recovery.handleClearFilters;
    return null;
  }

  render(<Harness />);
  return { clearFilters: () => clearFilters(), replaceListParams };
}

describe("useSessionsListRecovery — Clear filters (FEA-4201)", () => {
  it("strips BOTH explicit window bounds alongside the search term", () => {
    const { clearFilters, replaceListParams } = renderRecovery();

    clearFilters();

    const stripped = replaceListParams.mock.calls.at(-1)?.[1] as string[];
    expect(stripped).toEqual(expect.arrayContaining(["from", "to"]));
    expect(stripped).toContain(SEARCH_PARAM);
  });

  it("strips the rolling preset too, which this shell never reads itself", () => {
    const { clearFilters, replaceListParams } = renderRecovery();

    clearFilters();

    const stripped = replaceListParams.mock.calls.at(-1)?.[1] as string[];
    expect(stripped).toContain("range");
  });
});
