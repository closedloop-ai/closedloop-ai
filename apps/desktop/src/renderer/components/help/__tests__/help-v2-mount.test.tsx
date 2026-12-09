import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { render, screen, waitFor, within } from "@testing-library/react";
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

import { HELP_SURFACE_V2_TEST_ID } from "@repo/app/help/lib/docs-help-test-ids";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { HELP_COMPLETE_SURFACE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { helpPageHref } from "../../../navigation/route-table";
import { HelpView } from "../help-view";

const flagMock = vi.mocked(useFeatureFlagEnabled);

const SURFACE_TEST_ID = HELP_SURFACE_V2_TEST_ID;
const SPEC_SURFACE_TEST_ID_RE = /const SURFACE_TEST_ID = "([^"]+)";/;

const PRESERVED_DEEP_LINKS = [
  {
    expectedHref: "/help?page=concepts%2Floops",
    headingSlug: undefined,
    name: "a docs page",
    path: "concepts/loops",
    query: "page=concepts%2Floops",
  },
  {
    expectedHref: "/help?page=concepts%2Floops&heading=lifecycle",
    headingSlug: "lifecycle",
    name: "a docs page at a heading anchor",
    path: "concepts/loops",
    query: "page=concepts%2Floops&heading=lifecycle",
  },
] as const;

const NAV = {
  groups: [
    {
      group: "Getting Started",
      pages: [
        {
          group: "Getting Started",
          path: "getting-started/overview",
          title: "Overview",
        },
      ],
    },
    {
      group: "Concepts",
      pages: [{ group: "Concepts", path: "concepts/loops", title: "Loops" }],
    },
  ],
};

const STATUS = {
  available: true,
  docsSiteUrl: "https://closedloop.ai/docs",
  generatedAt: new Date(0).toISOString(),
  pageCount: 2,
  sourceCommit: "abc123",
};

const PAGE_TITLES: Record<string, string> = {
  "concepts/loops": "Loops",
  "getting-started/overview": "Overview",
};

function installDocsHelp(overrides: Record<string, unknown> = {}) {
  const api = {
    getPage: vi.fn(async (path: string) => ({
      kind: "found",
      page: {
        body: `## Lifecycle\n\nBody of ${PAGE_TITLES[path] ?? path}.`,
        headings: [{ level: 2, slug: "lifecycle", text: "Lifecycle" }],
        path,
        title: PAGE_TITLES[path] ?? path,
      },
    })),
    nav: vi.fn(async () => NAV),
    search: vi.fn(async () => ({ hits: [], query: "" })),
    status: vi.fn(async () => STATUS),
    ...overrides,
  };
  Object.defineProperty(window, "desktopApi", {
    configurable: true,
    value: { docsHelp: api },
  });
  return api;
}

function setFlags({ completeSurface }: { completeSurface: boolean }): void {
  flagMock.mockImplementation((key: string) =>
    key === HELP_COMPLETE_SURFACE_FEATURE_FLAG_KEY ? completeSurface : true
  );
}

let originalDesktopApi: PropertyDescriptor | undefined;
let scrollIntoViewSpy: Mock<(id: string) => void>;
let originalScrollIntoView: PropertyDescriptor | undefined;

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

describe("the spellings the desktop E2E hard-codes", () => {
  it("matches the test id the surface actually emits", () => {
    const spec = readFileSync(
      resolve(process.cwd(), "test/e2e/help-surface-v2.spec.ts"),
      "utf8"
    );
    const specLiteral = SPEC_SURFACE_TEST_ID_RE.exec(spec)?.[1];

    expect(specLiteral).toBe(HELP_SURFACE_V2_TEST_ID);
  });
});

describe("desktop Help deep links survive the move to HelpSurfaceV2 (AC1)", () => {
  it("still builds the exact hrefs the command palette and bookmarks carry", () => {
    for (const link of PRESERVED_DEEP_LINKS) {
      expect(helpPageHref(link.path, link.headingSlug)).toBe(link.expectedHref);
    }
  });

  it.each(PRESERVED_DEEP_LINKS.map((link) => [link.name, link] as const))(
    "opens %s inside the shared surface",
    async (_name, link) => {
      setFlags({ completeSurface: true });
      const api = installDocsHelp();
      searchParamsMock.current = new URLSearchParams(link.query);

      render(<HelpView />);

      const surface = await screen.findByTestId(SURFACE_TEST_ID);
      await waitFor(() =>
        expect(
          within(surface).getByRole("heading", { level: 1, name: "Loops" })
        ).toBeTruthy()
      );
      expect(api.getPage).toHaveBeenCalledWith(link.path);
    }
  );

  it("scrolls to the heading anchor the deep link names, and only then", async () => {
    setFlags({ completeSurface: true });
    installDocsHelp();
    searchParamsMock.current = new URLSearchParams(
      "page=concepts%2Floops&heading=lifecycle"
    );

    render(<HelpView />);

    await screen.findByTestId(SURFACE_TEST_ID);
    await waitFor(() =>
      expect(scrollIntoViewSpy).toHaveBeenCalledWith("lifecycle")
    );
  });

  it("does not scroll when the deep link names no anchor", async () => {
    setFlags({ completeSurface: true });
    installDocsHelp();
    searchParamsMock.current = new URLSearchParams("page=concepts%2Floops");

    render(<HelpView />);

    const surface = await screen.findByTestId(SURFACE_TEST_ID);
    await waitFor(() =>
      expect(
        within(surface).getByRole("heading", { level: 1, name: "Loops" })
      ).toBeTruthy()
    );
    expect(scrollIntoViewSpy).not.toHaveBeenCalled();
  });

  it("auto-selects the first navigable page when no deep link is given", async () => {
    setFlags({ completeSurface: true });
    const api = installDocsHelp();

    render(<HelpView />);

    const surface = await screen.findByTestId(SURFACE_TEST_ID);
    await waitFor(() =>
      expect(
        within(surface).getByRole("heading", { level: 1, name: "Overview" })
      ).toBeTruthy()
    );
    expect(api.getPage).toHaveBeenCalledWith("getting-started/overview");
  });
});

describe("the help-complete-surface gate picks the body (AC1)", () => {
  it("renders the shell's own composition, with no surface root, when the key is off", async () => {
    setFlags({ completeSurface: false });
    installDocsHelp();
    searchParamsMock.current = new URLSearchParams("page=concepts%2Floops");

    render(<HelpView />);

    expect(
      await screen.findByRole("heading", { level: 1, name: "Loops" })
    ).toBeTruthy();
    expect(screen.queryByTestId(SURFACE_TEST_ID)).toBeNull();
  });
});
