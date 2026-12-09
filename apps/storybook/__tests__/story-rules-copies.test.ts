// @vitest-environment node
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { copiedHelperFindings } from "../scripts/check-story-rules.mjs";
import {
  COPIED_STORY_HELPER_RULE,
  COPY_MIN_TOKENS,
  containment,
  findCopiedStoryHelpers,
  storyHelperDeclarations,
} from "../scripts/story-rules-copies.mjs";
import { parseSource } from "../scripts/story-rules-scan.mjs";

const ROUTES = `function storyRoutes(projectId: string) {
  return [
    { method: "GET", path: "/me", respond: () => null },
    { method: "GET", path: "/teams/*", respond: () => [] },
    { method: "GET", path: "/projects", respond: () => [{ id: projectId }] },
    {
      method: "GET",
      path: "/artifacts/collaborators",
      respond: ({ searchParams }) => ({
        results: searchParams.getAll("artifactIds").map((artifactId) => ({
          artifactId,
          commentCount: 0,
          collaborators: { availability: "complete", people: [] },
        })),
      }),
    },
  ];
}`;

const COPIED_ROUTES = `const storyRoutes = [
    { method: "GET", path: "/me", respond: () => null },
    { method: "GET", path: "/teams/*", respond: () => [] },
    { method: "GET", path: "/projects", respond: () => [project] },
    {
      method: "GET",
      path: "/artifacts/collaborators",
      respond: ({ searchParams }) => ({
        results: searchParams.getAll("artifactIds").map((artifactId) => ({
          artifactId,
          commentCount: 0,
          collaborators: { availability: "complete", people: [] },
        })),
      }),
    },
    { method: "POST", path: "/artifacts/related-sessions", respond: () => ({}) },
  ];`;

const UNRELATED = `function boardColumns(statuses: string[]) {
  const columns = statuses.map((status, index) => ({
    id: \`column-\${index}\`,
    label: status.toUpperCase(),
    limit: index * 3 + 1,
    collapsed: index % 2 === 0,
  }));
  return columns.filter((column) => column.limit > 2).sort((a, b) => b.limit - a.limit);
}`;

const metaOf = (tag: string) =>
  `const meta = { title: "Composites/Shared/Thing", tags: ["${tag}"] };\nexport default meta;`;

function storyFile(key: string, body: string, tag = "stable") {
  return {
    key,
    sourceFile: parseSource(key, `${body}\n${metaOf(tag)}`),
    frozen: tag === "deprecated",
  };
}

describe("the declarations the rule compares", () => {
  it("reads top-level functions and consts, never story exports or the meta", () => {
    const names = storyHelperDeclarations(
      parseSource(
        "a.stories.tsx",
        `${ROUTES}\n${metaOf("stable")}\nexport ${COPIED_ROUTES.replace("storyRoutes", "Default")}`
      )
    ).map((declaration) => declaration.name);
    expect(names).toEqual(["storyRoutes"]);
  });

  it(`skips a declaration under ${COPY_MIN_TOKENS} tokens`, () => {
    expect(
      storyHelperDeclarations(
        parseSource(
          "a.stories.tsx",
          'const ORG = "org_test";\nfunction noop() { return 1; }'
        )
      )
    ).toEqual([]);
  });

  it("measures containment against the smaller declaration", () => {
    expect(
      containment(new Set(["a", "b"]), new Set(["a", "b", "c", "d"]))
    ).toBe(1);
    expect(containment(new Set(["a", "x"]), new Set(["a", "b", "c"]))).toBe(
      0.5
    );
    expect(containment(new Set(), new Set(["a"]))).toBe(0);
  });
});

describe("a helper copied between story files", () => {
  it("is reported on both files, each naming the other", () => {
    const findings = findCopiedStoryHelpers([
      storyFile("a/list.stories.tsx", ROUTES),
      storyFile("a/list-columns.stories.tsx", COPIED_ROUTES),
    ]);
    expect(findings.map((finding) => [finding.rule, finding.key])).toEqual([
      [COPIED_STORY_HELPER_RULE, "a/list-columns.stories.tsx"],
      [COPIED_STORY_HELPER_RULE, "a/list.stories.tsx"],
    ]);
    expect(findings[0].message).toContain("a/list.stories.tsx:1");
    expect(findings[0].message).toContain("non-story fixture module");
    expect(findings[1].message).toContain("a/list-columns.stories.tsx:1");
  });

  it("is reported once per copied declaration, so a second copy in the same file counts", () => {
    const findings = findCopiedStoryHelpers([
      storyFile("a/list.stories.tsx", `${ROUTES}\n${UNRELATED}`),
      storyFile(
        "a/list-columns.stories.tsx",
        `${COPIED_ROUTES}\n${UNRELATED.replace("boardColumns", "columnsFor")}`
      ),
    ]);
    expect(
      findings.filter((finding) => finding.key === "a/list-columns.stories.tsx")
    ).toHaveLength(2);
  });

  it("passes two files whose helpers differ", () => {
    expect(
      findCopiedStoryHelpers([
        storyFile("a/list.stories.tsx", ROUTES),
        storyFile("a/board.stories.tsx", UNRELATED),
      ])
    ).toEqual([]);
  });

  it("passes a helper repeated inside one file, which is not a copy between files", () => {
    expect(
      findCopiedStoryHelpers([
        storyFile("a/list.stories.tsx", `${ROUTES}\n${COPIED_ROUTES}`),
      ])
    ).toEqual([]);
  });

  it("reports nothing in a pair whose files are both frozen v1.0", () => {
    expect(
      findCopiedStoryHelpers([
        storyFile("a/old.stories.tsx", ROUTES, "deprecated"),
        storyFile("a/older.stories.tsx", COPIED_ROUTES, "deprecated"),
      ])
    ).toEqual([]);
  });

  it("reports only the live side of a copy taken from a frozen file", () => {
    const findings = findCopiedStoryHelpers([
      storyFile("a/old.stories.tsx", ROUTES, "deprecated"),
      storyFile("a/new.stories.tsx", COPIED_ROUTES),
    ]);
    expect(findings.map((finding) => finding.key)).toEqual([
      "a/new.stories.tsx",
    ]);
  });

  it("tells the live file alone to move the setup out when the source is frozen", () => {
    const [fromFrozen] = findCopiedStoryHelpers([
      storyFile("a/old.stories.tsx", ROUTES, "deprecated"),
      storyFile("a/new.stories.tsx", COPIED_ROUTES),
    ]);
    expect(fromFrozen.message).toContain("frozen v1.0");
    expect(fromFrozen.message).toContain("out of this story file");
    expect(fromFrozen.message).not.toContain("both story files");

    const [fromLive] = findCopiedStoryHelpers([
      storyFile("a/list.stories.tsx", ROUTES),
      storyFile("a/new.stories.tsx", COPIED_ROUTES),
    ]);
    expect(fromLive.message).toContain("both story files import");
    expect(fromLive.message).not.toContain("frozen v1.0");
  });
});

describe("the runner's file reading", () => {
  it("reads story files from disk, skips files that are not stories, and reads the deprecated tag", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "story-rules-copies-"));
    const write = (name: string, text: string) => {
      const file = path.join(dir, name);
      writeFileSync(file, text);
      return file;
    };
    const live = write("list.stories.tsx", `${ROUTES}\n${metaOf("stable")}`);
    const copy = write(
      "columns.stories.tsx",
      `${COPIED_ROUTES}\n${metaOf("stable")}`
    );
    const fixture = write("fixtures.ts", COPIED_ROUTES);
    const frozen = write(
      "old.stories.tsx",
      `${COPIED_ROUTES}\n${metaOf("deprecated")}`
    );

    const keys = copiedHelperFindings([live, copy, fixture, frozen]).map(
      (finding) => path.basename(finding.key)
    );
    expect(keys.sort()).toEqual(["columns.stories.tsx", "list.stories.tsx"]);
  });
});
