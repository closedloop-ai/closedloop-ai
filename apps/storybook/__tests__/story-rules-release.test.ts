// @vitest-environment node
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  applyBaseline,
  baseIsRequired,
  checkBaselineShrinks,
  missingBaseOutcome,
  rulesCheckedAt,
} from "../scripts/check-story-rules.mjs";
import {
  Bump,
  bumpBetween,
  checkReleaseAgainstBase,
  checkReleaseBump,
  checkVersionHistoryCounts,
  compareInventories,
  measureCounts,
  newestVersionHistoryEntry,
  renumberedVersion,
  requiredBump,
  storiesOfSource,
} from "../scripts/story-rules-release.mjs";

const story = (title: string, name: string) => ({
  id: `${title}::${name}`,
  title,
  name,
});

describe("storiesOfSource", () => {
  it("lists the story exports of a file under its meta title", () => {
    const stories = storiesOfSource(
      "x.stories.tsx",
      [
        'const meta = { title: "Composites/Shared/Thing" };',
        "export default meta;",
        "export const Default = {};",
        "export function Loading() { return null; }",
        "export const __namedExportsOrder = [];",
        "export type Story = {};",
      ].join("\n")
    );
    expect(stories.map((s) => s.id)).toEqual([
      "Composites/Shared/Thing::Default",
      "Composites/Shared/Thing::Loading",
    ]);
  });

  it("reads no story from a file with no literal title", () => {
    expect(
      storiesOfSource(
        "x.stories.tsx",
        "export default {};\nexport const A = {};"
      )
    ).toEqual([]);
  });
});

describe("bumpBetween", () => {
  it("names the level of the bump, and null when the version went down", () => {
    expect(bumpBetween("11.1.0", "12.0.0")).toBe(Bump.Major);
    expect(bumpBetween("11.1.0", "11.2.0")).toBe(Bump.Minor);
    expect(bumpBetween("11.1.0", "11.1.1")).toBe(Bump.Patch);
    expect(bumpBetween("11.1.0", "11.1.0")).toBe(Bump.None);
    expect(bumpBetween("11.1.0", "10.9.9")).toBeNull();
  });
});

describe("compareInventories", () => {
  it("reports a rename and a retitle as a removal plus an addition", () => {
    const base = [story("A/B", "One"), story("A/B", "Two")];
    const head = [
      story("A/B", "One"),
      story("A/C", "Two"),
      story("A/B", "Three"),
    ];
    const { added, removed } = compareInventories(base, head);
    expect(added.map((s) => s.id)).toEqual(["A/C::Two", "A/B::Three"]);
    expect(removed.map((s) => s.id)).toEqual(["A/B::Two"]);
  });
});

describe("compareInventories entries", () => {
  it("reports the entries that appear or disappear as a whole", () => {
    const base = [story("A/B", "One"), story("A/Gone", "One")];
    const head = [
      story("A/B", "One"),
      story("A/B", "Two"),
      story("A/New", "One"),
    ];
    const { addedEntries, removedEntries } = compareInventories(base, head);
    expect(addedEntries).toEqual(["A/New"]);
    expect(removedEntries).toEqual(["A/Gone"]);
  });
});

describe("requiredBump", () => {
  const none = {
    added: [] as ReturnType<typeof story>[],
    removed: [] as ReturnType<typeof story>[],
    addedEntries: [] as string[],
    removedEntries: [] as string[],
  };

  it("is a major for a surface added or removed", () => {
    const page = "Surfaces/Artifacts/Packs/Pack Detail";
    expect(
      requiredBump({
        ...none,
        removed: [story(page, "Default")],
        removedEntries: [page],
      })
    ).toBe(Bump.Major);
    expect(
      requiredBump({
        ...none,
        added: [story(page, "Default")],
        addedEntries: [page],
      })
    ).toBe(Bump.Major);
  });

  it("is a minor, not a major, for a retitled surface", () => {
    const retitle = (from: string, to: string | string[]) => {
      const targets = Array.isArray(to) ? to : [to];
      return requiredBump({
        ...none,
        removed: [story(from, "Default")],
        removedEntries: [from],
        added: targets.map((title) => story(title, "Default")),
        addedEntries: targets,
      });
    };
    expect(retitle("Surfaces/Labs/Inbox", "Surfaces/Inbox")).toBe(Bump.Minor);
    expect(
      retitle(
        "Surfaces/Other Pages/Lost work",
        "Surfaces/Other Pages/Lost Work"
      )
    ).toBe(Bump.Minor);
    expect(
      retitle("Surfaces/Sessions/Session Detail", [
        "Surfaces/Sessions/Session Detail/Overview",
        "Surfaces/Sessions/Session Detail/Timeline",
      ])
    ).toBe(Bump.Minor);
    expect(retitle("Surfaces/Labs/Packs", "Surfaces/Labs/Judges")).toBe(
      Bump.Major
    );
  });

  it("is a minor for a state added to or removed from an existing surface", () => {
    expect(
      requiredBump({
        ...none,
        removed: [story("Surfaces/Issues/Issue Detail", "Old")],
      })
    ).toBe(Bump.Minor);
  });

  it("is a minor for Composites and Patterns, entries included", () => {
    const entry = "Composites/Shared/Thing";
    expect(
      requiredBump({
        ...none,
        added: [story(entry, "New")],
        addedEntries: [entry],
      })
    ).toBe(Bump.Minor);
    expect(
      requiredBump({
        ...none,
        removed: [story("Patterns/Lists/Empty", "Gone")],
      })
    ).toBe(Bump.Minor);
  });

  it("is a patch for Primitives, Foundations and the v1.0 archive", () => {
    expect(
      requiredBump({
        ...none,
        added: [story("Primitives/Inputs/Checkbox Tree", "New")],
      })
    ).toBe(Bump.Patch);
    const archived = "Surfaces v1.0/Settings/Compute Targets";
    expect(
      requiredBump({
        ...none,
        removed: [story(archived, "Default")],
        removedEntries: [archived],
      })
    ).toBe(Bump.Patch);
  });

  it("is none when no story id changed", () => {
    expect(requiredBump(none)).toBe(Bump.None);
  });
});

describe("checkReleaseBump", () => {
  const input = {
    baseVersion: "11.1.0",
    headVersion: "11.1.0",
    newestEntryVersion: "11.1.0",
    added: [] as ReturnType<typeof story>[],
    removed: [] as ReturnType<typeof story>[],
    addedEntries: [] as string[],
    removedEntries: [] as string[],
  };
  const PAGE = "Surfaces/Artifacts/Packs/Pack Detail";

  it("passes a change that touches no story id", () => {
    expect(checkReleaseBump(input)).toEqual([]);
  });

  it("fails an added story with no bump", () => {
    const errors = checkReleaseBump({
      ...input,
      added: [story("Composites/Shared/B", "New")],
    });
    expect(errors[0]).toContain("needs a minor bump");
  });

  it("passes an added composite story with a minor bump and its entry", () => {
    expect(
      checkReleaseBump({
        ...input,
        added: [story("Composites/Shared/B", "New")],
        headVersion: "11.2.0",
        newestEntryVersion: "11.2.0",
      })
    ).toEqual([]);
  });

  it("passes a primitive story with a patch bump", () => {
    expect(
      checkReleaseBump({
        ...input,
        removed: [story("Primitives/Inputs/B", "Gone")],
        headVersion: "11.1.1",
        newestEntryVersion: "11.1.1",
      })
    ).toEqual([]);
  });

  it("fails a removed surface that is only a minor bump", () => {
    const errors = checkReleaseBump({
      ...input,
      removed: [story(PAGE, "Default")],
      removedEntries: [PAGE],
      headVersion: "11.2.0",
      newestEntryVersion: "11.2.0",
    });
    expect(errors[0]).toContain("needs a major bump");
  });

  it("passes a removed surface with a major bump and its entry", () => {
    expect(
      checkReleaseBump({
        ...input,
        removed: [story(PAGE, "Default")],
        removedEntries: [PAGE],
        headVersion: "12.0.0",
        newestEntryVersion: "12.0.0",
      })
    ).toEqual([]);
  });

  it("passes a bump above the level the change needs", () => {
    expect(
      checkReleaseBump({
        ...input,
        added: [story("Primitives/Inputs/B", "New")],
        headVersion: "11.2.0",
        newestEntryVersion: "11.2.0",
      })
    ).toEqual([]);
  });

  it("fails a bump whose Version History entry is not the new version", () => {
    const errors = checkReleaseBump({
      ...input,
      added: [story("Composites/Shared/B", "New")],
      headVersion: "11.2.0",
      newestEntryVersion: "11.1.0",
    });
    expect(errors[0]).toContain("newest Version History entry is 11.1.0");
  });

  it("fails a story added under a frozen v1.0 root even with a bump", () => {
    const errors = checkReleaseBump({
      ...input,
      added: [story("Composites v1.0/App Shell/Thing", "Extra")],
      headVersion: "11.2.0",
      newestEntryVersion: "11.2.0",
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("frozen root");
  });
});

describe("Version History counts", () => {
  const text = (composites: string) =>
    [
      "const RELEASES = [",
      "  {",
      '    version: "12.0.0",',
      "    contents: [",
      '      { level: "Primitives", entries: 1, stories: 2 },',
      `      { level: "Composites", ${composites} },`,
      '      { level: "Patterns", entries: 0, stories: 0 },',
      '      { level: "Surfaces", entries: 1, stories: 1 },',
      "    ],",
      "  },",
      '  { version: "11.1.0", contents: [] },',
      "];",
    ].join("\n");
  const measured = measureCounts([
    story("Primitives/A", "X"),
    story("Primitives/A", "Y"),
    story("Composites/A", "X"),
    story("Composites/B", "X"),
    story("Surfaces/A", "X"),
    story("Composites v1.0/Old", "X"),
  ]);

  it("reads the newest entry only", () => {
    expect(
      newestVersionHistoryEntry(text("entries: 2, stories: 2"))?.version
    ).toBe("12.0.0");
  });

  it("measures the four current levels and ignores v1.0", () => {
    expect(measured.get("Composites")).toEqual({ entries: 2, stories: 2 });
  });

  it("passes counts that equal the measured ones", () => {
    expect(
      checkVersionHistoryCounts({
        versionHistoryText: text("entries: 2, stories: 2"),
        packageVersion: "12.0.0",
        measured,
      })
    ).toEqual([]);
  });

  it("fails a count that differs from the measured one", () => {
    const errors = checkVersionHistoryCounts({
      versionHistoryText: text("entries: 2, stories: 3"),
      packageVersion: "12.0.0",
      measured,
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(
      "records Composites as 2 entries and 3 stories"
    );
  });

  it("fails a newest entry that is not the package version", () => {
    const errors = checkVersionHistoryCounts({
      versionHistoryText: text("entries: 2, stories: 2"),
      packageVersion: "12.1.0",
      measured,
    });
    expect(errors[0]).toContain("package.json is 12.1.0");
  });
});

describe("the shrink-only baseline", () => {
  const finding = (line: number) => ({
    rule: "no-op-handler",
    key: "a.stories.tsx",
    line,
    message: "a handler that does nothing",
  });
  const baseline = (count: number) => ({
    rules: { "no-op-handler": { "a.stories.tsx": { count } } },
  });

  it("passes when the instances equal the baseline", () => {
    expect(applyBaseline([finding(1)], baseline(1))).toEqual([]);
  });

  it("fails an instance beyond the baseline count", () => {
    const errors = applyBaseline([finding(1), finding(9)], baseline(1));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("2 found, 1 allowed");
  });

  it("fails a stale row that allows more than remain", () => {
    const errors = applyBaseline([finding(1)], baseline(3));
    expect(errors[0]).toContain("lower its count to 1");
  });

  it("fails a finding in a file the baseline does not list", () => {
    expect(applyBaseline([finding(1)], { rules: {} })).toHaveLength(1);
  });

  it("fails a baseline row above the merge base's own row", () => {
    const errors = checkBaselineShrinks(baseline(3), baseline(2));
    expect(errors[0]).toContain("may only shrink");
  });

  it("passes a baseline row at or below the merge base's", () => {
    expect(checkBaselineShrinks(baseline(1), baseline(2))).toEqual([]);
  });

  const twoRules = {
    rules: {
      "no-op-handler": { "a.stories.tsx": { count: 2 } },
      "copied-story-helper": { "b.stories.tsx": { count: 4 } },
    },
  };

  it("passes the rows of a rule the merge base did not check yet", () => {
    expect(
      checkBaselineShrinks(twoRules, baseline(2), new Set(["no-op-handler"]))
    ).toEqual([]);
  });

  it("still fails a grown row of a rule the merge base checked, beside a seeded rule", () => {
    const errors = checkBaselineShrinks(
      twoRules,
      baseline(1),
      new Set(["no-op-handler"])
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("[no-op-handler] a.stories.tsx");
  });

  it("fails rows the merge base had no row for once the base checks the rule", () => {
    const errors = checkBaselineShrinks(
      twoRules,
      baseline(2),
      new Set(["no-op-handler", "copied-story-helper"])
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("[copied-story-helper] b.stories.tsx");
  });
});

describe("the rules the merge base checks", () => {
  const SCRIPTS = "apps/storybook/scripts";

  it("are the ids quoted in any script module, including one added after the first rules", () => {
    const modules: Record<string, string> = {
      [`${SCRIPTS}/story-rules-scan.mjs`]:
        'export const StoryRule = { NoopHandler: "no-op-handler" };',
      [`${SCRIPTS}/story-rules-later.mjs`]: 'export const RULE = "later-rule";',
      [`${SCRIPTS}/story-rules-baseline.json`]:
        '{ "rules": { "copied-story-helper": {} } }',
    };
    expect(
      rulesCheckedAt(
        "base",
        ["no-op-handler", "later-rule", "copied-story-helper"],
        {
          list: () => Object.keys(modules),
          read: (_ref: string, file: string) => modules[file],
        }
      )
    ).toEqual(new Set(["no-op-handler", "later-rule"]));
  });

  it("finds every rule the baseline holds in the working tree's script modules", () => {
    const scriptsDir = path.join(import.meta.dirname, "..", "scripts");
    const baseline: { rules: Record<string, unknown> } = JSON.parse(
      readFileSync(path.join(scriptsDir, "story-rules-baseline.json"), "utf8")
    );
    const ruleIds = Object.keys(baseline.rules);
    expect(
      rulesCheckedAt("HEAD", ruleIds, {
        list: () => readdirSync(scriptsDir).map((name) => `${SCRIPTS}/${name}`),
        read: (_ref: string, file: string) =>
          readFileSync(path.join(scriptsDir, path.basename(file)), "utf8"),
      })
    ).toEqual(new Set(ruleIds));
  });
});

describe("a missing merge base", () => {
  it("is an error where the base is required", () => {
    const outcome = missingBaseOutcome(true);
    expect(outcome.errors).toHaveLength(1);
    expect(outcome.errors[0]).toContain("a skip here would read as a pass");
  });

  it("is a note, not an error, off CI", () => {
    const outcome = missingBaseOutcome(false);
    expect(outcome.errors).toEqual([]);
    expect(outcome.notes[0]).toContain("skipped");
  });

  it("is required on GitHub Actions and when asked for", () => {
    expect(baseIsRequired({ GITHUB_ACTIONS: "true" })).toBe(true);
    expect(baseIsRequired({ STORYBOOK_RULES_REQUIRE_BASE: "1" })).toBe(true);
    expect(baseIsRequired({})).toBe(false);
  });
});

describe("the release check against a git base", () => {
  const MAIN_TS = (globs: string[]) =>
    `export default { stories: [${globs.map((glob) => JSON.stringify(glob)).join(", ")}] };\n`;
  const COMPONENTS_GLOB =
    "../../../packages/app/*/components/**/*.stories.@(ts|tsx)";
  const STORY = [
    'const meta = { title: "Composites/Shared/Moved Thing" };',
    "export default meta;",
    "export const Default = {};",
    "",
  ].join("\n");
  const VERSION_HISTORY = (version: string) =>
    `const RELEASES = [{ version: "${version}", contents: [] }];\n`;

  function run(root: string, ...args: string[]) {
    return execFileSync("git", args, {
      cwd: root,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "t",
        GIT_AUTHOR_EMAIL: "t@example.com",
        GIT_COMMITTER_NAME: "t",
        GIT_COMMITTER_EMAIL: "t@example.com",
      },
    });
  }

  function write(root: string, relativePath: string, text: string) {
    const absolute = path.join(root, relativePath);
    mkdirSync(path.dirname(absolute), { recursive: true });
    writeFileSync(absolute, text);
  }

  function repoAtBase() {
    const root = mkdtempSync(path.join(tmpdir(), "release-base-"));
    run(root, "init", "-q");
    write(
      root,
      "apps/storybook/.storybook/main.ts",
      MAIN_TS([COMPONENTS_GLOB])
    );
    write(root, "apps/storybook/package.json", '{ "version": "11.0.0" }\n');
    write(root, "packages/app/foo/components/thing.stories.tsx", STORY);
    run(root, "add", "-A");
    run(root, "commit", "-q", "-m", "base");
    return { root, base: run(root, "rev-parse", "HEAD").trim() };
  }

  const check = (root: string, base: string) =>
    checkReleaseAgainstBase({
      base,
      root,
      versionHistoryText: VERSION_HISTORY("11.0.0"),
      packageVersion: "11.0.0",
    });

  it("passes a tree that changed no story", () => {
    const { root, base } = repoAtBase();
    expect(check(root, base)).toEqual([]);
  });

  it("fails an unchanged story moved where no glob collects it, since its URL is gone", () => {
    const { root, base } = repoAtBase();
    mkdirSync(path.join(root, "packages/app/foo/lib"), { recursive: true });
    run(
      root,
      "mv",
      "packages/app/foo/components/thing.stories.tsx",
      "packages/app/foo/lib/thing.stories.tsx"
    );
    const errors = check(root, base);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("needs a minor bump");
  });

  it("passes a story moved between two collected directories, whose URL is unchanged", () => {
    const { root, base } = repoAtBase();
    mkdirSync(path.join(root, "packages/app/foo/components/v2"), {
      recursive: true,
    });
    run(
      root,
      "mv",
      "packages/app/foo/components/thing.stories.tsx",
      "packages/app/foo/components/v2/thing.stories.tsx"
    );
    expect(check(root, base)).toEqual([]);
  });

  it("fails a glob change that drops stories, with no story file edited", () => {
    const { root, base } = repoAtBase();
    write(
      root,
      "apps/storybook/.storybook/main.ts",
      MAIN_TS(["../../../packages/app/*/examples/**/*.stories.@(ts|tsx)"])
    );
    const errors = check(root, base);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("needs a minor bump");
  });

  it("fails a glob change that adds stories, which needs a minor bump", () => {
    const { root, base } = repoAtBase();
    write(
      root,
      "packages/app/foo/lib/extra.stories.tsx",
      STORY.replace("Moved Thing", "Extra Thing")
    );
    write(
      root,
      "apps/storybook/.storybook/main.ts",
      MAIN_TS([
        COMPONENTS_GLOB,
        "../../../packages/app/*/lib/**/*.stories.@(ts|tsx)",
      ])
    );
    const errors = check(root, base);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("needs a minor bump");
  });

  describe("across a Version History renumber", () => {
    const HISTORY_PATH =
      "apps/storybook/stories/start-here-version-history.stories.tsx";
    const RELEASE = (version: string, formerly?: string) =>
      `{ version: "${version}",${formerly ? ` formerly: "${formerly}",` : ""} date: "2026-10-29", contents: [] }`;

    function renumberedRepo() {
      const { root } = repoAtBase();
      write(root, "apps/storybook/package.json", '{ "version": "24.0.0" }\n');
      write(root, HISTORY_PATH, `const RELEASES = [${RELEASE("24.0.0")}];\n`);
      run(root, "add", "-A");
      run(root, "commit", "-q", "-m", "release 24.0.0");
      const base = run(root, "rev-parse", "HEAD").trim();
      run(root, "rm", "-q", "packages/app/foo/components/thing.stories.tsx");
      return { root, base };
    }

    const checkAt = (root: string, base: string, head: string) =>
      checkReleaseAgainstBase({
        base,
        root,
        versionHistoryText: `const RELEASES = [${RELEASE(head)}, ${RELEASE("10.0.0", "24.0.0")}];\n`,
        packageVersion: head,
      });

    it("passes a minor bump from the number the base's release carries now", () => {
      const { root, base } = renumberedRepo();
      expect(checkAt(root, base, "10.1.0")).toEqual([]);
    });

    it("still fails a missing bump from that number", () => {
      const { root, base } = renumberedRepo();
      const errors = checkAt(root, base, "10.0.1");
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain("needs a minor bump");
    });
  });
});

describe("a Version History renumber since the base (ISS-11363, #9359)", () => {
  const COUNTS =
    'contents: [{ level: "Composites", entries: 99, stories: 714 }]';
  const entry = (version: string, extra = "", counts = COUNTS) =>
    `  { version: "${version}",${extra} date: "2026-10-29", ${counts} },`;
  const history = (...entries: string[]) =>
    ["const RELEASES = [", ...entries, "];", ""].join("\n");
  const baseHistory = history(entry("24.0.0"), entry("23.0.0"));
  const renumbered = (counts = COUNTS) =>
    history(
      entry("10.2.1"),
      entry("10.0.0", ' formerly: "24.0.0",', counts),
      entry("9.0.0", ' formerly: "23.0.0",')
    );
  const removedComposite = {
    added: [] as ReturnType<typeof story>[],
    removed: [story("Composites/Shared/Activity Card", "Rail Look")],
  };

  it("names the number the base's release carries now", () => {
    expect(
      renumberedVersion({
        baseVersion: "24.0.0",
        baseVersionHistoryText: baseHistory,
        versionHistoryText: renumbered(),
      })
    ).toBe("10.0.0");
  });

  it("matches no entry whose counts differ from the base's release", () => {
    expect(
      renumberedVersion({
        baseVersion: "24.0.0",
        baseVersionHistoryText: baseHistory,
        versionHistoryText: renumbered(
          'contents: [{ level: "Composites", entries: 99, stories: 1 }]'
        ),
      })
    ).toBeUndefined();
  });

  it("is undefined when nothing was renumbered", () => {
    expect(
      renumberedVersion({
        baseVersion: "24.0.0",
        baseVersionHistoryText: baseHistory,
        versionHistoryText: history(entry("24.1.0"), entry("24.0.0")),
      })
    ).toBeUndefined();
  });

  it("passes a minor bump from the renumbered base", () => {
    expect(
      checkReleaseBump({
        ...removedComposite,
        baseVersion: "24.0.0",
        renumberedBaseVersion: "10.0.0",
        headVersion: "10.2.1",
        newestEntryVersion: "10.2.1",
      })
    ).toEqual([]);
  });

  it("still fails a missing bump from the renumbered base", () => {
    const errors = checkReleaseBump({
      ...removedComposite,
      baseVersion: "24.0.0",
      renumberedBaseVersion: "10.0.0",
      headVersion: "10.0.1",
      newestEntryVersion: "10.0.1",
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("needs a minor bump");
    expect(errors[0]).toContain("24.0.0 on the base, renumbered 10.0.0");
  });

  it("fails the same lower version when no renumber names the base", () => {
    const errors = checkReleaseBump({
      ...removedComposite,
      baseVersion: "24.0.0",
      headVersion: "10.2.1",
      newestEntryVersion: "10.2.1",
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("needs a minor bump");
  });
});
