import type { GlobalSearchResponse } from "@repo/api/src/types/search";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import type { SearchPanelState } from "@repo/app/search/hooks/use-search";
import type { OfferedSearchHit } from "@repo/app/search/lib/search-display";
import { MY_ARTIFACTS_NAV_PATH } from "@repo/app/shared/lib/my-artifacts-nav";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, test, vi } from "vitest";
import { SearchResults } from "../search-results";

const RE_ALPHA_SESSION = /Alpha session/;
const RE_SEARCH_ERROR = /Couldn't load results/;
const RE_RESULT_FOR = /results? for/;
const RE_TRY_AGAIN = /Try again/i;
const RE_NO_RESULTS = /No results|Nothing matched your query/;

const routerReplaceMock = vi.fn();
const useGlobalSearchMock = vi.fn();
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
    useGlobalSearch: (...args: unknown[]) => useGlobalSearchMock(...args),
    useSearchPanelState: (...args: unknown[]) =>
      useSearchPanelStateMock(...args),
  };
});

describe("SearchResults", () => {
  beforeEach(() => {
    searchParams = new URLSearchParams("q=alpha");
    routerReplaceMock.mockClear();
    useGlobalSearchMock.mockReset();
    useSearchPanelStateMock.mockReset();
    useSearchPanelStateMock.mockReturnValue(panelState());
  });

  test("runs unified FTS search off the URL query and renders the count strip", () => {
    useSearchPanelStateMock.mockReturnValue(panelState({ results: [hit()] }));

    render(<SearchResults />);

    expect(useSearchPanelStateMock).toHaveBeenCalledWith({ query: "alpha" });
    expect(screen.getAllByText('1 result for "alpha"').length).toBe(2);
    expect(useGlobalSearchMock).not.toHaveBeenCalled();
  });

  test("shows an N+ count when the response carries a nextCursor (more pages)", () => {
    useSearchPanelStateMock.mockReturnValue(
      panelState({ results: [hit()], nextCursor: "cursor-2" })
    );

    render(<SearchResults />);

    expect(screen.getAllByText('1+ results for "alpha"').length).toBe(2);
    expect(screen.queryByText('1 result for "alpha"')).toBeNull();
  });

  test("renders a cross-entity hit with its type, snippet, and deep link", () => {
    useSearchPanelStateMock.mockReturnValue(
      panelState({
        results: [
          hit({
            title: "Alpha session",
            snippet: "run the <b>alpha</b> session",
            entityType: SearchEntityType.AgentSession,
            entityId: "session-1",
            deepLink: "/sessions/session-1",
          }),
        ],
      })
    );

    render(<SearchResults />);

    expect(screen.getByText("Session")).toBeInTheDocument();
    expect(screen.getByText("alpha")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: RE_ALPHA_SESSION })
    ).toHaveAttribute("href", "/acme/sessions/session-1");
  });

  test("submitting the query bar commits the raw query to the URL q param", async () => {
    const user = userEvent.setup();

    render(<SearchResults />);

    const input = screen.getByRole("textbox", { name: "Search query" });
    await user.clear(input);
    await user.type(input, "beta type:project{Enter}");

    expect(routerReplaceMock).toHaveBeenLastCalledWith(
      "/acme/search?q=beta+type%3Aproject",
      { scroll: false }
    );
  });

  test("lands the empty on-ramp (not a request) when the query is below the floor", () => {
    searchParams = new URLSearchParams("q=");

    render(<SearchResults />);

    expect(screen.getByText("Search everything")).toBeInTheDocument();
    expect(screen.queryByText(RE_RESULT_FOR)).toBeNull();
  });

  test("renders an error state without leaving a spinner", () => {
    useSearchPanelStateMock.mockReturnValue(panelState({ isError: true }));

    render(<SearchResults />);

    expect(screen.getByText(RE_SEARCH_ERROR)).toBeInTheDocument();
  });

  test("surfaces a malformed-filter 400 message inline for the user to fix", () => {
    useSearchPanelStateMock.mockReturnValue(
      panelState({
        isError: true,
        filterErrorMessage: "Unknown priority value: huge",
      })
    );

    render(<SearchResults />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Unknown priority value: huge"
    );
    expect(screen.queryByText(RE_SEARCH_ERROR)).toBeNull();
  });

  test("shows the generic error copy for a non-filter failure", () => {
    useSearchPanelStateMock.mockReturnValue(
      panelState({ isError: true, filterErrorMessage: undefined })
    );

    render(<SearchResults />);

    expect(screen.getByText(RE_SEARCH_ERROR)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  test("retries the failed query via refetch, not a same-URL replace", async () => {
    const user = userEvent.setup();
    const refetch = vi.fn();
    useSearchPanelStateMock.mockReturnValue(
      panelState({ isError: true, refetch })
    );

    render(<SearchResults />);

    await user.click(screen.getByRole("button", { name: RE_TRY_AGAIN }));

    expect(refetch).toHaveBeenCalledTimes(1);
    expect(routerReplaceMock).not.toHaveBeenCalled();
  });

  test("suppresses the result-count strip while an error is active", () => {
    useSearchPanelStateMock.mockReturnValue(panelState({ isError: true }));

    render(<SearchResults />);

    expect(screen.getByText(RE_SEARCH_ERROR)).toBeInTheDocument();
    expect(screen.queryAllByText(RE_RESULT_FOR)).toHaveLength(0);
  });

  test("makes no result claim beside a filter error — no count, no empty state", () => {
    useSearchPanelStateMock.mockReturnValue(
      panelState({
        isError: true,
        filterErrorMessage: "Unknown priority value: huge",
      })
    );

    render(<SearchResults />);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Unknown priority value: huge"
    );
    expect(screen.queryAllByText(RE_RESULT_FOR)).toHaveLength(0);
    expect(screen.queryAllByText(RE_NO_RESULTS)).toHaveLength(0);
  });

  test("renders a SETTLED empty search as the empty state plus an honest 0-count", () => {
    useSearchPanelStateMock.mockReturnValue(
      panelState({ results: [], isError: false, isLoading: false })
    );

    render(<SearchResults />);

    expect(screen.getByText("No results")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Nothing matched your query. Try broadening the terms or removing a filter."
      )
    ).toBeInTheDocument();
    expect(screen.getAllByText('0 results for "alpha"').length).toBe(2);
    expect(screen.queryByText(RE_SEARCH_ERROR)).toBeNull();
    expect(useSearchPanelStateMock).toHaveBeenCalledWith({ query: "alpha" });
  });

  test("does not render the empty state's copy on a failed search", () => {
    useSearchPanelStateMock.mockReturnValue(
      panelState({ results: [], isError: true })
    );

    render(<SearchResults />);

    expect(screen.getByText(RE_SEARCH_ERROR)).toBeInTheDocument();
    expect(screen.queryAllByText(RE_NO_RESULTS)).toHaveLength(0);
  });

  test("distinguishes a still-loading search from a settled empty one", () => {
    useSearchPanelStateMock.mockReturnValue(
      panelState({ results: [], isLoading: true })
    );

    render(<SearchResults />);

    expect(screen.getAllByText('Searching for "alpha"…').length).toBe(2);
    expect(screen.queryByText('0 results for "alpha"')).toBeNull();
  });

  test("forwards a legacy ?types= param as an inline type: token and normalizes the URL", () => {
    searchParams = new URLSearchParams("q=alpha&types=project");
    useSearchPanelStateMock.mockReturnValue(panelState({ results: [hit()] }));

    render(<SearchResults />);

    expect(useSearchPanelStateMock).toHaveBeenCalledWith({
      query: "alpha type:project",
    });
    expect(routerReplaceMock).toHaveBeenCalledWith(
      "/acme/search?q=alpha+type%3Aproject",
      { scroll: false }
    );
  });

  test("renders the tag search summary using the legacy hook", () => {
    searchParams = new URLSearchParams("tagId=tag-123");
    useGlobalSearchMock.mockReturnValue({
      data: globalResponse({
        query: "",
        tagId: "tag-123",
        tagName: "Urgent",
      }),
      isLoading: false,
    });

    render(<SearchResults />);

    expect(useGlobalSearchMock).toHaveBeenCalledWith({ tagId: "tag-123" });
    expect(useSearchPanelStateMock).not.toHaveBeenCalled();
    expect(
      screen.getByText('0 results tagged with "Urgent"')
    ).toBeInTheDocument();
  });

  test("clears text results to the empty on-ramp (not away to my tasks)", async () => {
    const user = userEvent.setup();
    useSearchPanelStateMock.mockReturnValue(panelState({ results: [hit()] }));

    render(<SearchResults />);

    await user.click(screen.getByRole("button", { name: "Clear search" }));

    expect(routerReplaceMock).toHaveBeenCalledWith("/acme/search", {
      scroll: false,
    });
    expect(routerReplaceMock).not.toHaveBeenCalledWith(
      `/acme${MY_ARTIFACTS_NAV_PATH}`,
      {
        scroll: false,
      }
    );
  });

  test("clears tag results back to My Artifacts", async () => {
    searchParams = new URLSearchParams("tagId=tag-123");
    useGlobalSearchMock.mockReturnValue({
      data: globalResponse({ query: "", tagId: "tag-123", tagName: "Urgent" }),
      isLoading: false,
    });
    const user = userEvent.setup();

    render(<SearchResults />);

    await user.click(screen.getByRole("button", { name: "Clear search" }));

    expect(routerReplaceMock).toHaveBeenCalledWith(
      `/acme${MY_ARTIFACTS_NAV_PATH}`,
      {
        scroll: false,
      }
    );
  });
});

function globalResponse(
  overrides: Partial<GlobalSearchResponse>
): GlobalSearchResponse {
  return {
    documents: [],
    projects: [],
    query: "",
    ...overrides,
  };
}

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

function hit(overrides: Partial<OfferedSearchHit> = {}): OfferedSearchHit {
  return {
    entityType: SearchEntityType.Document,
    entityId: "doc-1",
    title: "Alpha doc",
    snippet: "the <b>alpha</b> doc",
    rank: 0.5,
    updatedAt: new Date("2026-01-01"),
    deepLink: "/documents/doc-1",
    ...overrides,
  };
}
