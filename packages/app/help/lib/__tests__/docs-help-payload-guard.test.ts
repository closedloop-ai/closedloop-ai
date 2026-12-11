import { describe, expect, it } from "vitest";
import type { DocsHelpNavGroup, DocsHelpPage } from "../docs-help-payload";
import {
  firstNavigablePath,
  isSearchHitsUnreadable,
  readNavGroups,
  readReaderPage,
  readSearchHits,
} from "../docs-help-payload-guard";

const GETTING_STARTED = {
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
};

const CONCEPTS = {
  group: "Concepts",
  pages: [{ path: "concepts/loops", title: "Loops", group: "Concepts" }],
};

const GROUP_WITHOUT_PAGES = { group: "Reference" };

const OVERVIEW_PAGE = {
  path: "getting-started/overview",
  title: "Overview",
  description: "Start here.",
  headings: [{ level: 2, text: "Lifecycle", slug: "lifecycle" }],
  body: "## Lifecycle\n\nPlain text body.",
  renderBody: "## Lifecycle\n\nMarkdown body.",
};

function asNavGroups(value: unknown): readonly DocsHelpNavGroup[] {
  return value as readonly DocsHelpNavGroup[];
}

function asPage(value: unknown): DocsHelpPage {
  return value as DocsHelpPage;
}

describe("readSearchHits", () => {
  const HIT = {
    path: "concepts/loops",
    title: "Loops",
    group: "Concepts",
    matchField: "heading",
    score: 20,
    excerpt: "A loop lifecycle…",
    headingSlug: "lifecycle",
  };
  const asHits = (value: unknown) =>
    value as unknown as readonly Parameters<typeof readSearchHits>[0][number][];

  it("returns well-formed hits untouched", () => {
    expect(readSearchHits(asHits([HIT]))).toStrictEqual([HIT]);
  });

  it.each([
    ["a reply with no hits array", undefined],
    ["a non-array hits field", "nope"],
    ["a null hits field", null],
  ])("answers with nothing for %s", (_name, hits) => {
    expect(readSearchHits(asHits(hits))).toStrictEqual([]);
  });

  it.each([
    ["a title React would throw on", { title: { text: "Loops" } }],
    ["an excerpt React would throw on", { excerpt: { text: "…" } }],
    ["a missing path", { path: undefined }],
    ["a matchField absent from the label map", { matchField: "invented" }],
    ["a non-string matchField", { matchField: 3 }],
  ])("drops a hit with %s and keeps the rest", (_name, overrides) => {
    expect(
      readSearchHits(asHits([{ ...HIT, ...overrides }, HIT]))
    ).toStrictEqual([HIT]);
  });

  it.each([
    ["a reply with no hits array", undefined],
    ["a non-array hits field", "nope"],
    ["a null hits field", null],
  ])("reports %s as unreadable", (_name, hits) => {
    expect(isSearchHitsUnreadable(asHits(hits))).toBe(true);
  });

  it("does not call a search that genuinely matched nothing unreadable", () => {
    expect(isSearchHitsUnreadable(asHits([]))).toBe(false);
  });
});

describe("readNavGroups", () => {
  it("returns a well-formed tree untouched and refuses nothing", () => {
    expect(
      readNavGroups(asNavGroups([GETTING_STARTED, CONCEPTS]))
    ).toStrictEqual({
      groups: [GETTING_STARTED, CONCEPTS],
      refusedGroups: 0,
      treeUnreadable: false,
    });
  });

  it("drops only the group that lost its pages array, and counts it", () => {
    expect(
      readNavGroups(
        asNavGroups([GETTING_STARTED, GROUP_WITHOUT_PAGES, CONCEPTS])
      )
    ).toStrictEqual({
      groups: [GETTING_STARTED, CONCEPTS],
      refusedGroups: 1,
      treeUnreadable: false,
    });
  });

  it("drops a whole group when one of its page rows is unrenderable", () => {
    const objectTitle = {
      group: "Reference",
      pages: [{ path: "reference/cli", title: { text: "CLI" } }],
    };

    expect(readNavGroups(asNavGroups([objectTitle, CONCEPTS]))).toStrictEqual({
      groups: [CONCEPTS],
      refusedGroups: 1,
      treeUnreadable: false,
    });
  });

  it("keeps a page row that merely omits its optional group", () => {
    const ungrouped = {
      group: "Reference",
      pages: [{ path: "reference/cli", title: "CLI" }],
    };

    expect(readNavGroups(asNavGroups([ungrouped]))).toStrictEqual({
      groups: [ungrouped],
      refusedGroups: 0,
      treeUnreadable: false,
    });
  });

  it("reports a non-array tree as UNREADABLE, not as one refused section", () => {
    expect(readNavGroups(asNavGroups(null))).toStrictEqual({
      groups: [],
      refusedGroups: 0,
      treeUnreadable: true,
    });
  });

  it("reports a genuinely empty tree as refusing nothing", () => {
    expect(readNavGroups([])).toStrictEqual({
      groups: [],
      refusedGroups: 0,
      treeUnreadable: false,
    });
  });
});

describe("firstNavigablePath", () => {
  it("picks the first page of the first readable group", () => {
    expect(firstNavigablePath(asNavGroups([GETTING_STARTED, CONCEPTS]))).toBe(
      "getting-started/overview"
    );
  });

  it("skips an unreadable FIRST group instead of throwing on it", () => {
    expect(
      firstNavigablePath(asNavGroups([GROUP_WITHOUT_PAGES, CONCEPTS]))
    ).toBe("concepts/loops");
  });

  it("skips a readable group that simply has no pages", () => {
    const emptyGroup = { group: "Reference", pages: [] };

    expect(firstNavigablePath(asNavGroups([emptyGroup, CONCEPTS]))).toBe(
      "concepts/loops"
    );
  });

  it("reports no navigable page rather than a made-up one", () => {
    expect(firstNavigablePath(asNavGroups([GROUP_WITHOUT_PAGES]))).toBeNull();
  });
});

describe("readReaderPage", () => {
  it("returns a well-formed page untouched", () => {
    expect(readReaderPage(asPage(OVERVIEW_PAGE))).toStrictEqual(OVERVIEW_PAGE);
  });

  it("keeps a page that ships only the flattened body", () => {
    const olderBundlePage = {
      path: "concepts/loops",
      title: "Loops",
      headings: [],
      body: "Plain text only.",
    };

    expect(readReaderPage(asPage(olderBundlePage))).toStrictEqual(
      olderBundlePage
    );
  });

  it("refuses a page whose body is missing rather than drawing it blank", () => {
    const { body: _body, ...withoutBody } = OVERVIEW_PAGE;

    expect(readReaderPage(asPage(withoutBody))).toBeNull();
  });

  it("refuses a page whose renderBody is present but not markdown text", () => {
    expect(
      readReaderPage(asPage({ ...OVERVIEW_PAGE, renderBody: { mdx: "…" } }))
    ).toBeNull();
  });

  it("refuses a page whose title React would throw on", () => {
    expect(
      readReaderPage(asPage({ ...OVERVIEW_PAGE, title: { text: "Loops" } }))
    ).toBeNull();
  });

  it("refuses a page whose description is present but not text", () => {
    expect(
      readReaderPage(asPage({ ...OVERVIEW_PAGE, description: 42 }))
    ).toBeNull();
  });

  it("keeps a page that simply omits its optional description", () => {
    const { description: _description, ...withoutDescription } = OVERVIEW_PAGE;

    expect(readReaderPage(asPage(withoutDescription))).toStrictEqual(
      withoutDescription
    );
  });

  it("refuses a page whose path cannot be put in the View online href", () => {
    expect(
      readReaderPage(asPage({ ...OVERVIEW_PAGE, path: undefined }))
    ).toBeNull();
  });
});
