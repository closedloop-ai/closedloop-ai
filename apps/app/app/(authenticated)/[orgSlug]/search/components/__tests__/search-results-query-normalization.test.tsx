import type { SearchPanelState } from "@repo/app/search/hooks/use-search";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { SearchResults } from "../search-results";

const routerReplaceMock = vi.fn();
const useSearchPanelStateMock = vi.fn();

let searchParams = new URLSearchParams("q=alpha");

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: () => false,
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ orgSlug: "acme" }),
  usePathname: () => "/acme/search",
  useRouter: () => ({
    back: vi.fn(),
    push: vi.fn(),
    refresh: vi.fn(),
    replace: routerReplaceMock,
  }),
  useSearchParams: () => searchParams,
}));

vi.mock("@/hooks/use-org-slug", () => ({
  useOrgSlug: () => "acme",
}));

vi.mock("@repo/app/search/components/search-typeahead", () => ({
  SearchTypeahead: ({
    value,
    onValueChange,
    onSubmit,
  }: {
    value: string;
    onValueChange: (next: string) => void;
    onSubmit: (next: string) => void;
  }) => (
    <input
      aria-label="Search query"
      onChange={(event) => onValueChange(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          onSubmit(value);
        }
      }}
      value={value}
    />
  ),
}));

vi.mock("@repo/app/search/hooks/use-search", async () => {
  const actual = await vi.importActual<
    typeof import("@repo/app/search/hooks/use-search")
  >("@repo/app/search/hooks/use-search");
  return {
    ...actual,
    useSearchPanelState: (...args: unknown[]) =>
      useSearchPanelStateMock(...args),
  };
});

describe("SearchResults unified panel — URL/query normalization edges", () => {
  beforeEach(() => {
    searchParams = new URLSearchParams("q=alpha");
    routerReplaceMock.mockClear();
    useSearchPanelStateMock.mockReset();
    useSearchPanelStateMock.mockReturnValue(panelState());
  });

  test("falls back to an empty query when the URL carries neither q nor tagId", () => {
    searchParams = new URLSearchParams("");

    render(<SearchResults />);

    expect(screen.getByText("Search everything")).toBeInTheDocument();
    expect(screen.getByRole("textbox", { name: "Search query" })).toHaveValue(
      ""
    );
    expect(routerReplaceMock).not.toHaveBeenCalled();
  });

  test("reseeds the query bar when the URL query changes externally (e.g. back/forward navigation)", async () => {
    const { rerender } = render(<SearchResults />);
    expect(screen.getByRole("textbox", { name: "Search query" })).toHaveValue(
      "alpha"
    );

    searchParams = new URLSearchParams("q=beta");
    rerender(<SearchResults />);

    await waitFor(() => {
      expect(screen.getByRole("textbox", { name: "Search query" })).toHaveValue(
        "beta"
      );
    });
    expect(routerReplaceMock).not.toHaveBeenCalled();
  });

  test("folds an invalid legacy ?types= value to an empty query and still normalizes the URL", () => {
    searchParams = new URLSearchParams("types=bogus");

    render(<SearchResults />);

    expect(screen.getByText("Search everything")).toBeInTheDocument();
    expect(routerReplaceMock).toHaveBeenCalledWith("/acme/search", {
      scroll: false,
    });
  });
});

function panelState(
  overrides: Partial<SearchPanelState> = {}
): SearchPanelState {
  return {
    results: [],
    isLoading: false,
    isRetrying: false,
    isError: false,
    filterErrorMessage: undefined,
    nextCursor: null,
    refetch: vi.fn(),
    ...overrides,
  };
}
