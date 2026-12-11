import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactElement } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mock,
  vi,
} from "vitest";

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: vi.fn(),
}));

const searchParamsMock = { current: new URLSearchParams() };
vi.mock("@repo/navigation/use-search-params-value", () => ({
  useSearchParamsValue: () => searchParamsMock.current,
}));

const H2_LINE_RE = /^## (.+)$/m;

vi.mock(
  "@closedloop-ai/design-system/components/ui/primitives/markdown-content",
  () => ({
    MarkdownContent: ({
      text,
      components,
    }: {
      text: string;
      components?: { h2?: (props: { children: string }) => ReactElement };
    }) => {
      const heading = H2_LINE_RE.exec(text)?.[1];
      const H2 = components?.h2;
      return (
        <div data-testid="markdown-body">
          {heading && H2 ? <H2>{heading}</H2> : null}
          {text}
        </div>
      );
    },
  })
);

import { DOCS_HELP_SEARCH_FAILED_TITLE } from "@repo/app/help/lib/docs-help-labels";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { HELP_COMPLETE_SURFACE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import type {
  DocsHelpGetPageResult,
  DocsHelpNavResult,
  DocsHelpSearchResult,
  DocsHelpStatus,
} from "../../../../shared/docs-help-contract";
import { HelpView } from "../help-view";

const flagMock = vi.mocked(useFeatureFlagEnabled);

function enableLegacyHelp(): void {
  flagMock.mockImplementation(
    (key: string) => key !== HELP_COMPLETE_SURFACE_FEATURE_FLAG_KEY
  );
}
const LOOPS_HIT_NAME_RE = /Loops/;
const VIEW_ONLINE_NAME_RE = /View online/;
const NO_RESULTS_RE = /No results for/;

const NAV: DocsHelpNavResult = {
  groups: [
    {
      group: "Getting Started",
      pages: [
        {
          path: "getting-started/overview",
          title: "Overview",
          group: "Getting Started",
        },
        {
          path: "getting-started/api-keys",
          title: "API keys",
          group: "Getting Started",
        },
      ],
    },
    {
      group: "Concepts",
      pages: [{ path: "concepts/loops", title: "Loops", group: "Concepts" }],
    },
  ],
};

const STATUS: DocsHelpStatus = {
  available: true,
  sourceCommit: "abc123",
  generatedAt: new Date(0).toISOString(),
  pageCount: 3,
  docsSiteUrl: "https://closedloop.ai/docs",
};

function pageResult(path: string, title: string): DocsHelpGetPageResult {
  return {
    kind: "found",
    page: {
      path,
      title,
      headings: [{ level: 2, text: "Lifecycle", slug: "lifecycle" }],
      body: `## Lifecycle\n\nBody of ${title}.`,
    },
  };
}

type DocsHelpApiMock = {
  status: ReturnType<typeof vi.fn>;
  nav: ReturnType<typeof vi.fn>;
  getPage: ReturnType<typeof vi.fn>;
  search: ReturnType<typeof vi.fn>;
};

let originalDesktopApi: PropertyDescriptor | undefined;
let scrollIntoViewSpy: Mock<(id: string) => void>;
let originalScrollIntoView: PropertyDescriptor | undefined;

function installDocsHelp(
  overrides: Partial<DocsHelpApiMock> = {}
): DocsHelpApiMock {
  const api: DocsHelpApiMock = {
    status: vi.fn(async () => STATUS),
    nav: vi.fn(async () => NAV),
    getPage: vi.fn(async (path: string) =>
      pageResult(path, path.split("/").at(-1) ?? path)
    ),
    search: vi.fn(
      async (): Promise<DocsHelpSearchResult> => ({ query: "", hits: [] })
    ),
    ...overrides,
  };
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { docsHelp: api },
  });
  return api;
}

beforeEach(() => {
  originalDesktopApi = Object.getOwnPropertyDescriptor(window, "desktopApi");
  searchParamsMock.current = new URLSearchParams();
  originalScrollIntoView = Object.getOwnPropertyDescriptor(
    window.HTMLElement.prototype,
    "scrollIntoView"
  );
  scrollIntoViewSpy = vi.fn<(id: string) => void>();
  Object.defineProperty(window.HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value(this: HTMLElement) {
      scrollIntoViewSpy(this.id);
    },
  });
  vi.clearAllMocks();
});

afterEach(() => {
  vi.restoreAllMocks();
  if (originalScrollIntoView) {
    Object.defineProperty(
      window.HTMLElement.prototype,
      "scrollIntoView",
      originalScrollIntoView
    );
  } else {
    Reflect.deleteProperty(window.HTMLElement.prototype, "scrollIntoView");
  }
  if (originalDesktopApi) {
    Object.defineProperty(window, "desktopApi", originalDesktopApi);
  } else {
    Reflect.deleteProperty(window, "desktopApi");
  }
});

describe("desktop HelpView, help-complete-surface OFF (FEA-3844)", () => {
  it("renders the meta.json nav tree and loads the first page when the flag is on", async () => {
    enableLegacyHelp();
    installDocsHelp();
    render(<HelpView />);

    await screen.findByText("Getting Started");
    expect(screen.getByRole("button", { name: "Overview" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "API keys" })).toBeTruthy();
    expect(screen.getByText("Concepts")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Loops" })).toBeTruthy();

    await waitFor(() =>
      expect(screen.getByTestId("markdown-body").textContent).toContain(
        "Body of overview"
      )
    );
  });

  it("jumps to a page + heading anchor from a search hit (search-jump)", async () => {
    enableLegacyHelp();
    const api = installDocsHelp({
      search: vi.fn(
        async (): Promise<DocsHelpSearchResult> => ({
          query: "lifecycle",
          hits: [
            {
              path: "concepts/loops",
              title: "Loops",
              group: "Concepts",
              matchField: "heading",
              score: 20,
              excerpt: "A loop lifecycle…",
              headingSlug: "lifecycle",
            },
          ],
        })
      ),
    });
    render(<HelpView />);
    await screen.findByText("Getting Started");

    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search documentation" }),
      { target: { value: "lifecycle" } }
    );

    const hit = await screen.findByRole("button", { name: LOOPS_HIT_NAME_RE });
    fireEvent.click(hit);

    await waitFor(() =>
      expect(api.getPage).toHaveBeenCalledWith("concepts/loops")
    );
    await waitFor(() =>
      expect(screen.getByTestId("markdown-body").textContent).toContain(
        "Body of loops"
      )
    );
  });

  it("opens the page from a ?page=&heading= deep link (command-palette Docs pick, M3)", async () => {
    enableLegacyHelp();
    searchParamsMock.current = new URLSearchParams({
      page: "concepts/loops",
      heading: "lifecycle",
    });
    const api = installDocsHelp();
    render(<HelpView />);

    await screen.findByText("Getting Started");

    await waitFor(() =>
      expect(api.getPage).toHaveBeenCalledWith("concepts/loops")
    );
    await waitFor(() =>
      expect(screen.getByTestId("markdown-body").textContent).toContain(
        "Body of loops"
      )
    );
    await waitFor(() =>
      expect(scrollIntoViewSpy).toHaveBeenCalledWith("lifecycle")
    );
  });

  it("scrolls to the heading on the TARGET page after a cross-page search-jump (not the stale page)", async () => {
    enableLegacyHelp();
    installDocsHelp({
      getPage: vi.fn(
        async (path: string): Promise<DocsHelpGetPageResult> => ({
          kind: "found",
          page: {
            path,
            title: path.split("/").at(-1) ?? path,
            headings: [],
            body:
              path === "concepts/loops"
                ? "## Lifecycle\n\nBody of loops."
                : "## Overview\n\nBody of overview.",
          },
        })
      ),
      search: vi.fn(
        async (): Promise<DocsHelpSearchResult> => ({
          query: "lifecycle",
          hits: [
            {
              path: "concepts/loops",
              title: "Loops",
              group: "Concepts",
              matchField: "heading",
              score: 20,
              excerpt: "A loop lifecycle…",
              headingSlug: "lifecycle",
            },
          ],
        })
      ),
    });
    render(<HelpView />);
    await waitFor(() =>
      expect(screen.getByTestId("markdown-body").textContent).toContain(
        "Body of overview"
      )
    );

    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search documentation" }),
      { target: { value: "lifecycle" } }
    );
    const hit = await screen.findByRole("button", { name: LOOPS_HIT_NAME_RE });
    fireEvent.click(hit);

    await waitFor(() =>
      expect(screen.getByTestId("markdown-body").textContent).toContain(
        "Body of loops"
      )
    );
    await waitFor(() =>
      expect(scrollIntoViewSpy).toHaveBeenCalledWith("lifecycle")
    );
    expect(scrollIntoViewSpy).toHaveBeenCalledTimes(1);
  });

  it("shows the offline-unavailable state when the bundle isn't available", async () => {
    enableLegacyHelp();
    installDocsHelp({
      status: vi.fn(async () => ({ ...STATUS, available: false })),
      nav: vi.fn(async (): Promise<DocsHelpNavResult> => ({ groups: [] })),
    });
    render(<HelpView />);
    expect(
      await screen.findByText("Docs aren't available offline")
    ).toBeTruthy();
    expect(
      screen.getByRole("link", { name: VIEW_ONLINE_NAME_RE })
    ).toBeTruthy();
  });

  it("falls back to the unavailable state when an available bundle has no navigable pages", async () => {
    enableLegacyHelp();
    installDocsHelp({
      nav: vi.fn(async (): Promise<DocsHelpNavResult> => ({ groups: [] })),
    });
    render(<HelpView />);
    expect(
      await screen.findByText("Docs aren't available offline")
    ).toBeTruthy();
    expect(screen.queryByText("Select a page to start reading.")).toBeNull();
  });

  it("keeps the shipped body alive when the docs index arrives malformed", async () => {
    enableLegacyHelp();
    installDocsHelp({
      nav: vi.fn(
        async (): Promise<DocsHelpNavResult> =>
          ({
            groups: [{ group: "Corrupted" }, ...NAV.groups],
          }) as unknown as DocsHelpNavResult
      ),
    });

    render(<HelpView />);

    expect(
      await screen.findByRole("button", { name: "Overview" })
    ).toBeTruthy();
    expect(screen.getByText("Concepts")).toBeTruthy();
    expect(screen.queryByText("Corrupted")).toBeNull();
    expect(screen.queryByText("Docs aren't available offline")).toBeNull();
  });

  it("refuses a corrupt page instead of taking the route down with it", async () => {
    enableLegacyHelp();
    installDocsHelp({
      getPage: vi.fn(
        async (path: string): Promise<DocsHelpGetPageResult> =>
          ({
            kind: "found",
            page: {
              path,
              title: "Overview",
              headings: [],
              body: "readable",
              renderBody: { md: "## Lifecycle" },
            },
          }) as unknown as DocsHelpGetPageResult
      ),
    });

    render(<HelpView />);

    await waitFor(() =>
      expect(screen.getByText("This page can't be displayed")).toBeTruthy()
    );
    expect(screen.queryByTestId("markdown-body")).toBeNull();
  });

  it("renders the markdown-renderable body (renderBody) when present, not the flattened search body", async () => {
    enableLegacyHelp();
    installDocsHelp({
      getPage: vi.fn(
        async (path: string): Promise<DocsHelpGetPageResult> => ({
          kind: "found",
          page: {
            path,
            title: "Overview",
            headings: [{ level: 2, text: "Lifecycle", slug: "lifecycle" }],
            body: "Lifecycle Flattened prose for search.",
            renderBody: "## Lifecycle\n\n```ts\nconst x = 1;\n```",
          },
        })
      ),
    });
    render(<HelpView />);
    await waitFor(() =>
      expect(screen.getByTestId("markdown-body").textContent).toContain("```ts")
    );
    expect(screen.getByTestId("markdown-body").textContent).not.toContain(
      "Flattened prose for search"
    );
  });
});

describe("desktop HelpView, help-complete-surface OFF, a transport that failed (ISS-10044)", () => {
  it("says the page read failed rather than that the snapshot lacks the page", async () => {
    enableLegacyHelp();
    installDocsHelp({
      getPage: vi.fn(() => Promise.reject(new Error("ipc down"))),
    });
    render(<HelpView />);

    expect(await screen.findByText("Couldn't load this page")).toBeTruthy();
    expect(screen.queryByText("Page not found")).toBeNull();
  });

  it("still says a genuinely absent page is not in the snapshot", async () => {
    enableLegacyHelp();
    installDocsHelp({
      getPage: vi.fn(
        async (): Promise<DocsHelpGetPageResult> => ({ kind: "missing" })
      ),
    });
    render(<HelpView />);

    expect(await screen.findByText("Page not found")).toBeTruthy();
    expect(screen.queryByText("Couldn't load this page")).toBeNull();
  });

  it("says the search failed rather than that the query matched nothing", async () => {
    enableLegacyHelp();
    installDocsHelp({
      search: vi.fn(() => Promise.reject(new Error("index unreadable"))),
    });
    render(<HelpView />);
    await screen.findByText("Getting Started");

    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search documentation" }),
      { target: { value: "kubernetes" } }
    );

    expect(await screen.findByText(DOCS_HELP_SEARCH_FAILED_TITLE)).toBeTruthy();
    expect(screen.queryByText(NO_RESULTS_RE)).toBeNull();
  });

  it("still says a search that ran and matched nothing matched nothing", async () => {
    enableLegacyHelp();
    installDocsHelp({
      search: vi.fn(
        async (): Promise<DocsHelpSearchResult> => ({
          query: "kubernetes",
          hits: [],
        })
      ),
    });
    render(<HelpView />);
    await screen.findByText("Getting Started");

    fireEvent.change(
      screen.getByRole("searchbox", { name: "Search documentation" }),
      { target: { value: "kubernetes" } }
    );

    expect(await screen.findByText(NO_RESULTS_RE)).toBeTruthy();
    expect(screen.queryByText(DOCS_HELP_SEARCH_FAILED_TITLE)).toBeNull();
  });
});
