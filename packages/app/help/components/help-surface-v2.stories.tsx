import type { Meta, StoryObj } from "@storybook/react";
import type { DocsHelpNavGroup, DocsHelpPage } from "../lib/docs-help-payload";
import {
  DocsHelpBundleStatus,
  type DocsHelpSource,
} from "../lib/docs-help-source";
import { HelpSurfaceV2 } from "./help-surface-v2";

const SLUG_STRIP_RE = /[^a-z0-9\s-]/g;
const SLUG_SPACE_RE = /\s+/g;

function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(SLUG_STRIP_RE, "")
    .trim()
    .replace(SLUG_SPACE_RE, "-");
}

const NAV_GROUPS: readonly DocsHelpNavGroup[] = [
  {
    group: "Getting Started",
    pages: [
      { path: "getting-started/index", title: "Getting Started" },
      { path: "getting-started/prerequisites", title: "Prerequisites" },
      {
        path: "getting-started/install-desktop",
        title: "Install the desktop client",
      },
    ],
  },
  {
    group: "Concepts",
    pages: [{ path: "concepts/artifacts", title: "Artifacts" }],
  },
];

const PREREQUISITES_PAGE: DocsHelpPage = {
  body: "",
  description: "What you need installed before the first launch.",
  headings: [
    { level: 2, slug: "required-tools", text: "Required tools" },
    { level: 2, slug: "optional-tools", text: "Optional tools" },
  ],
  path: "getting-started/prerequisites",
  renderBody: [
    "## Required tools",
    "",
    "- Node.js 22 or newer",
    "- `git`, on your `PATH`",
    "",
    "## Optional tools",
    "",
    "Install these when you need them, not before.",
    "",
    "| Tool | Why |",
    "| --- | --- |",
    "| `gh` | Opening pull requests from the app |",
    "| `direnv` | Per-worktree environment files |",
  ].join("\n"),
  title: "Prerequisites",
};

function source(overrides: Partial<DocsHelpSource> = {}): DocsHelpSource {
  return {
    bundleStatus: DocsHelpBundleStatus.Ready,
    docsSiteUrl: "https://closedloop.ai/docs",
    isSearching: false,
    navGroups: NAV_GROUPS,
    onHeadingHandled: () => undefined,
    onSearchQueryChange: () => undefined,
    page: { kind: "found", page: PREREQUISITES_PAGE },
    pendingHeadingSlug: null,
    searchFailed: false,
    searchHits: [],
    searchQuery: "",
    selectPage: () => undefined,
    selectedPath: PREREQUISITES_PAGE.path,
    ...overrides,
  };
}

const STORY_CORPUS_COPY = {
  corpusUnavailableDetail:
    "The bundled documentation snapshot isn't available in this build.",
  corpusUnavailableTitle: "Docs aren't available offline",
  navEmptyDetail: "No documentation sections are listed in this build.",
  pageMissingDetail:
    "This page isn't in the bundled docs snapshot. It may be newer than your app.",
};

function render(overrides: Partial<DocsHelpSource> = {}) {
  return (
    <div className="h-[38rem]">
      <HelpSurfaceV2
        corpusCopy={STORY_CORPUS_COPY}
        slugifyHeading={slugifyHeading}
        source={source(overrides)}
      />
    </div>
  );
}

const meta = {
  args: { corpusCopy: STORY_CORPUS_COPY, slugifyHeading, source: source() },
  component: HelpSurfaceV2,
  tags: ["deprecated", "autodocs"],
  title: "Composites v1.0/Help/Help Surface V2",
} satisfies Meta<typeof HelpSurfaceV2>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Ready: Story = { render: () => render() };

export const Loading: Story = {
  render: () =>
    render({
      bundleStatus: DocsHelpBundleStatus.Loading,
      page: { kind: "loading" },
    }),
};

export const BundleUnavailable: Story = {
  render: () =>
    render({ bundleStatus: DocsHelpBundleStatus.Unavailable, navGroups: [] }),
};

export const PageLoading: Story = {
  render: () => render({ page: { kind: "loading" } }),
};

export const PageNotFound: Story = {
  render: () => render({ page: { kind: "missing" } }),
};

export const PageUnavailable: Story = {
  render: () => render({ page: { kind: "error" } }),
};

export const PageMalformed: Story = {
  render: () =>
    render({
      page: {
        kind: "found",
        page: {
          ...PREREQUISITES_PAGE,
          body: undefined,
        } as unknown as DocsHelpPage,
      },
    }),
};

export const UnreadableNavGroup: Story = {
  render: () =>
    render({
      navGroups: [
        { group: "Reference" },
        ...NAV_GROUPS,
      ] as unknown as readonly DocsHelpNavGroup[],
    }),
};

export const NavIndexUnreadable: Story = {
  render: () =>
    render({
      navGroups: [
        { group: "Reference" },
      ] as unknown as readonly DocsHelpNavGroup[],
    }),
};

export const SearchResults: Story = {
  render: () =>
    render({
      searchHits: [
        {
          excerpt: "Install these when you need them, not before.",
          headingSlug: "optional-tools",
          matchField: "heading",
          path: "getting-started/prerequisites",
          score: 12,
          title: "Prerequisites",
        },
      ],
      searchQuery: "tools",
    }),
};

export const SearchPending: Story = {
  render: () => render({ isSearching: true, searchQuery: "tools" }),
};

export const SearchNoResults: Story = {
  render: () => render({ searchQuery: "kubernetes" }),
};

export const SearchUnavailable: Story = {
  render: () => render({ searchFailed: true, searchQuery: "kubernetes" }),
};

export const NarrowWidth: Story = {
  parameters: { viewport: { defaultViewport: "mobile1" } },
  render: () => render(),
};
