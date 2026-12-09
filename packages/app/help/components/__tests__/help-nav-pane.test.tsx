import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DOCS_HELP_SEARCH_FAILED_TITLE,
  DOCS_MATCH_FIELD_LABEL,
} from "../../lib/docs-help-labels";
import {
  DOCS_HELP_VIEW_ONLINE_LABEL,
  DocsHelpMatchField,
  type DocsHelpNavGroup,
  type DocsHelpSearchHit,
} from "../../lib/docs-help-payload";
import {
  HELP_SURFACE_V2_NAV_INCOMPLETE_TEST_ID,
  HELP_SURFACE_V2_SEARCH_FAILED_TEST_ID,
} from "../../lib/docs-help-test-ids";
import { HelpNavPane } from "../help-nav-pane";

afterEach(cleanup);

const DOCS_SITE_URL = "https://docs.example.com";
const EMPTY_DETAIL = "This host ships no docs.";

const GROUPS: readonly DocsHelpNavGroup[] = [
  {
    group: "Start",
    pages: [
      { path: "start/intro", title: "Intro" },
      { path: "start/setup", title: "Setup" },
    ],
  },
];

const HITS: readonly DocsHelpSearchHit[] = [
  {
    excerpt: "Install the desktop app",
    headingSlug: "install",
    matchField: DocsHelpMatchField.Heading,
    path: "start/setup",
    score: 2,
    title: "Setup",
  },
  {
    excerpt: "",
    matchField: DocsHelpMatchField.Title,
    path: "start/intro",
    score: 1,
    title: "Intro",
  },
];

type Props = Parameters<typeof HelpNavPane>[0];

function renderPane(overrides: Partial<Props> = {}) {
  const props: Props = {
    docsSiteUrl: DOCS_SITE_URL,
    isSearching: false,
    navEmptyDetail: EMPTY_DETAIL,
    navGroups: GROUPS,
    onSearchQueryChange: vi.fn(),
    onSelect: vi.fn(),
    refusedGroups: 0,
    searchFailed: false,
    searchHits: [],
    searchQuery: "",
    selectedPath: null,
    treeUnreadable: false,
    ...overrides,
  };
  render(<HelpNavPane {...props} />);
  return props;
}

describe("HelpNavPane nav mode", () => {
  it("marks only the selected page current and selects a page without a heading", () => {
    const props = renderPane({ selectedPath: "start/setup" });
    expect(screen.getByRole("button", { name: "Setup" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    expect(screen.getByRole("button", { name: "Intro" })).not.toHaveAttribute(
      "aria-current"
    );
    fireEvent.click(screen.getByRole("button", { name: "Intro" }));
    expect(props.onSelect).toHaveBeenCalledWith("start/intro");
    expect(
      screen.queryByTestId(HELP_SURFACE_V2_NAV_INCOMPLETE_TEST_ID)
    ).toBeNull();
  });

  it("treats a whitespace-only query as nav mode", () => {
    renderPane({ searchQuery: "   " });
    expect(
      screen.getByRole("navigation", { name: "Documentation" })
    ).toBeTruthy();
  });

  it("forwards typed queries", () => {
    const props = renderPane();
    fireEvent.change(screen.getByRole("searchbox"), {
      target: { value: "auth" },
    });
    expect(props.onSearchQueryChange).toHaveBeenCalledWith("auth");
  });

  it("renders the unbrowsable empty state with the host detail and docs link when no groups exist", () => {
    renderPane({ navGroups: [] });
    expect(
      screen.getByRole("heading", { name: "Nothing to browse" })
    ).toBeTruthy();
    expect(screen.getByText(EMPTY_DETAIL)).toBeTruthy();
    expect(
      screen.getByRole("link", { name: DOCS_HELP_VIEW_ONLINE_LABEL })
    ).toHaveAttribute("href", DOCS_SITE_URL);
    expect(screen.queryByRole("navigation")).toBeNull();
  });

  it.each([
    {
      expected:
        "1 section of the docs index couldn't be read and isn't listed.",
      refusedGroups: 1,
      treeUnreadable: false,
    },
    {
      expected:
        "3 sections of the docs index couldn't be read and aren't listed.",
      refusedGroups: 3,
      treeUnreadable: false,
    },
    {
      expected: "The docs index couldn't be read, so no sections are listed.",
      refusedGroups: 2,
      treeUnreadable: true,
    },
    {
      expected: "The docs index couldn't be read, so no sections are listed.",
      refusedGroups: 0,
      treeUnreadable: true,
    },
  ])(
    "says $expected for refused=$refusedGroups unreadable=$treeUnreadable",
    ({ expected, refusedGroups, treeUnreadable }) => {
      renderPane({ refusedGroups, treeUnreadable });
      expect(
        screen.getByTestId(HELP_SURFACE_V2_NAV_INCOMPLETE_TEST_ID).textContent
      ).toBe(expected);
    }
  );
});

describe("HelpNavPane search mode", () => {
  it("shows the failed state even when hits exist", () => {
    renderPane({ searchFailed: true, searchHits: HITS, searchQuery: "x" });
    expect(
      screen.getByTestId(HELP_SURFACE_V2_SEARCH_FAILED_TEST_ID)
    ).toBeTruthy();
    expect(
      screen.getByRole("heading", { name: DOCS_HELP_SEARCH_FAILED_TITLE })
    ).toBeTruthy();
    expect(screen.queryByRole("list", { name: "Search results" })).toBeNull();
  });

  it("shows Searching… while a search with no hits is in flight", () => {
    renderPane({ isSearching: true, searchQuery: "auth" });
    expect(screen.getByText("Searching…")).toBeTruthy();
  });

  it("shows the trimmed query when a settled search has no hits", () => {
    renderPane({ searchQuery: "  auth  " });
    expect(screen.getByText('No results for "auth".')).toBeTruthy();
  });

  it("lists hits with their match label, excerpt only when present, and selects with the heading slug", () => {
    const props = renderPane({
      searchHits: HITS,
      searchQuery: "setup",
      selectedPath: "start/setup",
    });
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toBe(
      `Setup${DOCS_MATCH_FIELD_LABEL[DocsHelpMatchField.Heading]}Install the desktop app`
    );
    expect(items[1]?.textContent).toBe(
      `Intro${DOCS_MATCH_FIELD_LABEL[DocsHelpMatchField.Title]}`
    );
    const [setupButton, introButton] = screen.getAllByRole("button");
    expect(setupButton).toHaveAttribute("aria-current", "page");
    expect(introButton).not.toHaveAttribute("aria-current");
    if (!(setupButton && introButton)) {
      throw new Error("expected two hit buttons");
    }
    fireEvent.click(setupButton);
    expect(props.onSelect).toHaveBeenLastCalledWith("start/setup", "install");
    fireEvent.click(introButton);
    expect(props.onSelect).toHaveBeenLastCalledWith("start/intro", undefined);
  });
});
