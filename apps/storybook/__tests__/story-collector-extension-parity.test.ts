import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  storyExtensionsForDirectory,
  storyFileExtensions,
  storyGlobs,
} from "../scripts/story-globs.mjs";
import {
  collectAppCoreStoryFiles,
  collectDesktopStoryFiles,
  collectRootStoryFiles,
  storyStem,
  walkStoryFiles,
} from "../scripts/sync-component-catalog.mjs";
import { storybookStoryPatterns } from "./helpers/storybook-config-source";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const STORIES_ROOT = path.join(REPO_ROOT, "apps/storybook/stories");
const APP_PACKAGE_ROOT = path.join(REPO_ROOT, "packages/app");
const DESKTOP_COMPONENTS_ROOT = path.join(
  REPO_ROOT,
  "apps/desktop/src/renderer/components"
);
const BRACE_GROUP_SUFFIX = /@\(([^)]+)\)$/;
const UNCOVERED_DIRECTORY_MESSAGE = /under no story glob/;
const EMPTY_EXTENSION_SET_MESSAGE = /empty extension set/;
const SYNTHETIC_MAIN = `const config = {
  stories: [
    "../stories/**/*.mdx",
    "../stories/**/*.stories.@(ts|tsx)",
  ],
};
export default config;
`;
const COLOCATED_SYNTHETIC_MAIN = `const config = {
  stories: [
    "./root/**/*.stories.@(js|jsx|mjs|ts|tsx)",
    "./app/*/components/**/*.stories.@(ts|tsx)",
    "./desktop/components/**/*.stories.@(ts|tsx)",
  ],
};
export default config;
`;
const DIVERGENT_SUBTREE_SYNTHETIC_MAIN = `const config = {
  stories: [
    "./app/*/components/**/*.stories.@(ts|tsx)",
    "./app/*/examples/**/*.stories.@(js|jsx)",
  ],
};
export default config;
`;
const OBJECT_ENTRY_SYNTHETIC_MAIN = `const config = {
  stories: [
    { directory: "./app", files: "**/*.stories.@(ts|tsx)" },
  ],
};
export default config;
`;

let scratchDir: string;

beforeEach(() => {
  scratchDir = mkdtempSync(path.join(tmpdir(), "iss-10399-"));
});

afterEach(() => {
  rmSync(scratchDir, { force: true, recursive: true });
});

describe("story collector extension parity with .storybook/main.ts", () => {
  it("collects a story at every extension main.ts indexes, and nothing else", () => {
    const extensions = storyFileExtensions();
    const nested = path.join(scratchDir, "foundations");
    mkdirSync(nested);
    for (const extension of extensions) {
      writeFileSync(path.join(nested, `widget.stories.${extension}`), "");
    }
    writeFileSync(path.join(nested, "widget.stories.txt"), "");
    writeFileSync(path.join(nested, "widget.tsx"), "");

    const collected: string[] = walkStoryFiles(scratchDir, extensions)
      .map((file: string) => path.basename(file))
      .sort();

    expect(extensions.length).toBeGreaterThan(1);
    expect(collected).toEqual(
      extensions.map((extension) => `widget.stories.${extension}`).sort()
    );
  });

  it("strips the suffix at every indexed extension to reach the story id", () => {
    for (const extension of storyFileExtensions()) {
      expect(
        storyStem(path.join(scratchDir, `grid-table-v2.stories.${extension}`)),
        `a \`.stories.${extension}\` story's catalog id must be its stem, not its stem plus a leftover suffix`
      ).toBe("grid-table-v2");
    }
  });

  it("reads the accepted set out of the config it is given, not a copy of it", () => {
    const syntheticMain = path.join(scratchDir, "main.ts");
    writeFileSync(syntheticMain, SYNTHETIC_MAIN);

    expect(storyFileExtensions(syntheticMain)).toEqual(["ts", "tsx"]);
    expect(storyGlobs(syntheticMain)).toEqual([
      {
        dirSegments: path.resolve(scratchDir, "../stories/**").split(path.sep),
        extensions: ["ts", "tsx"],
      },
    ]);
  });

  it("accepts under each collector root exactly what main.ts indexes there", () => {
    const indexed = new Map<string, Set<string>>();
    for (const pattern of storybookStoryPatterns()) {
      const braceMatch = BRACE_GROUP_SUFFIX.exec(pattern);
      if (!(braceMatch && pattern.includes(".stories."))) {
        continue;
      }
      const absolute = path.resolve(
        REPO_ROOT,
        "apps/storybook/.storybook",
        pattern
      );
      const root = absolute.split(`${path.sep}*`)[0];
      const set = indexed.get(root) ?? new Set<string>();
      for (const extension of braceMatch[1].split("|")) {
        set.add(extension);
      }
      indexed.set(root, set);
    }

    expect(indexed.size).toBeGreaterThan(0);
    for (const [root, extensions] of indexed) {
      expect(
        storyExtensionsForDirectory(root),
        `storyExtensionsForDirectory answers a different extension set for ${path.relative(REPO_ROOT, root)} than .storybook/main.ts indexes there — a story in the difference is rendered by Storybook and invisible to catalog:sync. (Which set each collector PASSES is pinned by "narrows each colocated collector to its own root's extensions".)`
      ).toEqual([...extensions].sort());
    }
  });

  it("refuses a directory no story glob covers rather than collecting nothing", () => {
    expect(() => storyExtensionsForDirectory(scratchDir)).toThrow(
      UNCOVERED_DIRECTORY_MESSAGE
    );
    expect(() => walkStoryFiles(scratchDir, [])).toThrow(
      EMPTY_EXTENSION_SET_MESSAGE
    );
  });

  it("narrows each colocated collector to its own root's extensions", () => {
    const appRoot = path.join(scratchDir, "app");
    const appComponents = path.join(appRoot, "feature", "components");
    const desktopRoot = path.join(scratchDir, "desktop", "components");
    mkdirSync(appComponents, { recursive: true });
    mkdirSync(desktopRoot, { recursive: true });
    for (const dir of [appComponents, desktopRoot]) {
      writeFileSync(path.join(dir, "widget.stories.tsx"), "");
      writeFileSync(path.join(dir, "widget.stories.js"), "");
    }
    const mainPath = path.join(scratchDir, "main.ts");
    writeFileSync(mainPath, COLOCATED_SYNTHETIC_MAIN);

    expect(
      collectAppCoreStoryFiles(appRoot, mainPath).map((file: string) =>
        path.basename(file)
      )
    ).toEqual(["widget.stories.tsx"]);
    expect(
      collectDesktopStoryFiles(desktopRoot, mainPath).map((file: string) =>
        path.basename(file)
      )
    ).toEqual(["widget.stories.tsx"]);
  });

  it("keeps two globs sharing a static prefix from answering for each other", () => {
    const mainPath = path.join(scratchDir, "main.ts");
    writeFileSync(mainPath, DIVERGENT_SUBTREE_SYNTHETIC_MAIN);
    const appRoot = path.join(scratchDir, "app");
    const components = path.join(appRoot, "feature", "components");
    const examples = path.join(appRoot, "feature", "examples");
    mkdirSync(components, { recursive: true });
    mkdirSync(examples, { recursive: true });
    for (const dir of [components, examples]) {
      writeFileSync(path.join(dir, "widget.stories.tsx"), "");
      writeFileSync(path.join(dir, "widget.stories.js"), "");
    }

    expect(storyExtensionsForDirectory(components, mainPath)).toEqual([
      "ts",
      "tsx",
    ]);
    expect(storyExtensionsForDirectory(examples, mainPath)).toEqual([
      "js",
      "jsx",
    ]);
    expect(
      collectAppCoreStoryFiles(appRoot, mainPath).map((file: string) =>
        path.basename(file)
      )
    ).toEqual(["widget.stories.tsx"]);
  });

  it("resolves the object entry form Storybook also accepts", () => {
    const mainPath = path.join(scratchDir, "main.ts");
    writeFileSync(mainPath, OBJECT_ENTRY_SYNTHETIC_MAIN);

    expect(storyGlobs(mainPath)).toEqual([
      {
        dirSegments: path.join(scratchDir, "app", "**").split(path.sep),
        extensions: ["ts", "tsx"],
      },
    ]);
  });

  it("refuses an uncovered desktop root rather than reporting no stories", () => {
    expect(() => collectDesktopStoryFiles(scratchDir)).toThrow(
      UNCOVERED_DIRECTORY_MESSAGE
    );
    expect(
      collectDesktopStoryFiles(
        path.join(DESKTOP_COMPONENTS_ROOT, "absent-iss-10399")
      )
    ).toEqual([]);
  });

  it("keeps the three production collectors finding stories", () => {
    expect(collectRootStoryFiles().length).toBeGreaterThan(0);
    expect(collectAppCoreStoryFiles().length).toBeGreaterThan(0);
    expect(collectDesktopStoryFiles().length).toBeGreaterThan(0);
    expect(storyExtensionsForDirectory(STORIES_ROOT).length).toBe(5);
    expect(storyExtensionsForDirectory(APP_PACKAGE_ROOT)).toEqual([
      "ts",
      "tsx",
    ]);
    expect(storyExtensionsForDirectory(DESKTOP_COMPONENTS_ROOT)).toEqual([
      "ts",
      "tsx",
    ]);
  });
});
