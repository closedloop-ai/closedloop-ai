import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript6";
import { describe, expect, it } from "vitest";
import {
  STORYBOOK_DIR,
  storybookStoryPatterns,
} from "./helpers/storybook-config-source";

const HARNESS_COMPONENT = "AppCoreStoryProviders";
const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const STORY_FILE = /\.stories\.(?:js|jsx|mjs|ts|tsx)$/;

const HARNESS_MODULE_PATH = path.join(
  REPO_ROOT,
  "packages/app/shared/storybook/decorators"
);
const HARNESS_MODULE_SPECIFIER = "@repo/app/shared/storybook/decorators";

const STORY_ROOTS = [
  "apps/storybook/stories",
  "packages/app",
  "apps/desktop/src/renderer/components",
];

describe("the app-core story harness is mounted once, globally", () => {
  const storiesByRoot = new Map(
    STORY_ROOTS.map((root) => [
      root,
      collectStoryFiles(path.join(REPO_ROOT, root)),
    ])
  );
  const storyFiles = [...storiesByRoot.values()].flat().sort();

  it("finds the story corpus at all", () => {
    expect(storyFiles.length).toBeGreaterThan(100);
  });

  it("finds stories under every root, not just one", () => {
    const empty = [...storiesByRoot.entries()]
      .filter(([, files]) => files.length === 0)
      .map(([root]) => root);
    expect(empty, "story roots contributing no story files").toEqual([]);
  });

  it("covers every story root `.storybook/main.ts` indexes", () => {
    const patterns = storybookStoryPatterns();
    expect(
      patterns.length,
      "no `stories` patterns parsed out of .storybook/main.ts"
    ).toBeGreaterThan(0);

    const roots = STORY_ROOTS.map((root) => path.join(REPO_ROOT, root));
    const uncovered = patterns.filter((pattern) => {
      const absolute = path.resolve(STORYBOOK_DIR, pattern);
      return !roots.some(
        (root) => absolute === root || absolute.startsWith(`${root}${path.sep}`)
      );
    });

    expect(
      uncovered,
      `.storybook/main.ts indexes ${uncovered.join(", ")}, which no entry in STORY_ROOTS contains — stories under it would be swept by Storybook and skipped by this guard while the suite stayed green. Add the root to STORY_ROOTS.`
    ).toEqual([]);
  });

  it(`no story renders its own <${HARNESS_COMPONENT}>`, () => {
    const offenders = storyFiles
      .filter((file) => rendersHarness(readFileSync(file, "utf8"), file))
      .map((file) => path.relative(REPO_ROOT, file));

    expect(
      offenders,
      `These stories mount a second ${HARNESS_COMPONENT}, which replaces the preview's shared navigation port with a private "org-test" one. Delete the wrapper and move any queryData/apiRoutes/enabledFlags to parameters.appCore.`
    ).toEqual([]);
  });
});

describe("rendersHarness", () => {
  const STORY_PATH = path.join(
    REPO_ROOT,
    "packages/app/agents/components/sessions/example.stories.tsx"
  );
  const RELATIVE_SPECIFIER = "../../../shared/storybook/decorators";

  it("resolves against a harness module that actually exists", () => {
    const resolved = [".tsx", ".ts"].some((extension) =>
      existsSync(`${HARNESS_MODULE_PATH}${extension}`)
    );
    expect(resolved, `${HARNESS_MODULE_PATH} does not exist`).toBe(true);
  });

  it("detects a plain named import mounted as JSX", () => {
    const source = `
      import { ${HARNESS_COMPONENT} } from "${HARNESS_MODULE_SPECIFIER}";
      export const Story = { render: () => <${HARNESS_COMPONENT}><div /></${HARNESS_COMPONENT}> };
    `;
    expect(rendersHarness(source, STORY_PATH)).toBe(true);
  });

  it("detects an ALIASED import mounted under its local name", () => {
    const source = `
      import { ${HARNESS_COMPONENT} as Providers } from "${HARNESS_MODULE_SPECIFIER}";
      export const Story = { render: () => <Providers><div /></Providers> };
    `;
    expect(rendersHarness(source, STORY_PATH)).toBe(true);
  });

  it("detects a namespace import mounted as a qualified tag", () => {
    const source = `
      import * as decorators from "${HARNESS_MODULE_SPECIFIER}";
      export const Story = {
        render: () => <decorators.${HARNESS_COMPONENT}><div /></decorators.${HARNESS_COMPONENT}>,
      };
    `;
    expect(rendersHarness(source, STORY_PATH)).toBe(true);
  });

  it("detects it through a RELATIVE specifier too", () => {
    const source = `
      import { ${HARNESS_COMPONENT} } from "${RELATIVE_SPECIFIER}";
      export const Story = { render: () => <${HARNESS_COMPONENT} /> };
    `;
    expect(rendersHarness(source, STORY_PATH)).toBe(true);
  });

  it("does NOT fire on a prose-only mention", () => {
    const source = `
      /**
       * ${HARNESS_COMPONENT} is mounted by the preview, not here. Do not wrap
       * this story in <${HARNESS_COMPONENT}> — pin parameters.appCore instead.
       */
      export const Story = { render: () => <div /> }; // ${HARNESS_COMPONENT}
    `;
    expect(rendersHarness(source, STORY_PATH)).toBe(false);
  });

  it("does NOT fire on a same-named component from another module", () => {
    const source = `
      import { ${HARNESS_COMPONENT} } from "./local-lookalike";
      export const Story = { render: () => <${HARNESS_COMPONENT} /> };
    `;
    expect(rendersHarness(source, STORY_PATH)).toBe(false);
  });

  it("does NOT fire on an import that is never mounted", () => {
    const source = `
      import { ${HARNESS_COMPONENT} } from "${HARNESS_MODULE_SPECIFIER}";
      export type Props = Parameters<typeof ${HARNESS_COMPONENT}>[0];
    `;
    expect(rendersHarness(source, STORY_PATH)).toBe(false);
  });
});

function collectStoryFiles(
  root: string,
  readdir: ReadDir = (dir) => readdirSync(dir, { withFileTypes: true })
): string[] {
  const found: string[] = [];
  const walk = (dir: string, isRoot: boolean): void => {
    let entries: WalkEntry[];
    try {
      entries = readdir(dir);
    } catch (err: unknown) {
      if (isRoot) {
        throw err;
      }
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") {
        return;
      }
      throw err;
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        if (entry.name === "node_modules" || entry.name.startsWith(".")) {
          continue;
        }
        walk(path.join(dir, entry.name), false);
      } else if (entry.isFile() && STORY_FILE.test(entry.name)) {
        found.push(path.join(dir, entry.name));
      }
    }
  };
  walk(root, true);
  return found;
}

function rendersHarness(source: string, filePath: string): boolean {
  const file = ts.createSourceFile(
    filePath,
    source,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.TSX
  );

  const { componentBindings, namespaceBindings } = harnessBindings(
    file,
    filePath
  );
  if (componentBindings.size === 0 && namespaceBindings.size === 0) {
    return false;
  }

  let found = false;
  const visit = (node: ts.Node): void => {
    if (found) {
      return;
    }
    if (
      (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) &&
      isHarnessTag(node.tagName, componentBindings, namespaceBindings)
    ) {
      found = true;
      return;
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(file, visit);
  return found;
}

function harnessBindings(
  file: ts.SourceFile,
  filePath: string
): { componentBindings: Set<string>; namespaceBindings: Set<string> } {
  const componentBindings = new Set<string>();
  const namespaceBindings = new Set<string>();

  for (const statement of file.statements) {
    if (
      !(
        ts.isImportDeclaration(statement) &&
        ts.isStringLiteral(statement.moduleSpecifier) &&
        isHarnessModule(statement.moduleSpecifier.text, filePath)
      )
    ) {
      continue;
    }
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamespaceImport(bindings)) {
      namespaceBindings.add(bindings.name.text);
      continue;
    }
    if (bindings && ts.isNamedImports(bindings)) {
      for (const element of bindings.elements) {
        const imported = element.propertyName?.text ?? element.name.text;
        if (imported === HARNESS_COMPONENT) {
          componentBindings.add(element.name.text);
        }
      }
    }
  }

  return { componentBindings, namespaceBindings };
}

function isHarnessModule(specifier: string, fromFile: string): boolean {
  if (specifier.startsWith(".")) {
    return (
      path.resolve(path.dirname(fromFile), specifier) === HARNESS_MODULE_PATH
    );
  }
  return specifier === HARNESS_MODULE_SPECIFIER;
}

function isHarnessTag(
  tagName: ts.JsxTagNameExpression,
  componentBindings: ReadonlySet<string>,
  namespaceBindings: ReadonlySet<string>
): boolean {
  if (ts.isIdentifier(tagName)) {
    return componentBindings.has(tagName.text);
  }
  return (
    ts.isPropertyAccessExpression(tagName) &&
    ts.isIdentifier(tagName.expression) &&
    namespaceBindings.has(tagName.expression.text) &&
    tagName.name.text === HARNESS_COMPONENT
  );
}

function fakeEntry(name: string, kind: "file" | "dir"): WalkEntry {
  return {
    name,
    isFile: () => kind === "file",
    isDirectory: () => kind === "dir",
  };
}

function errno(code: string): NodeJS.ErrnoException {
  const err = new Error(code) as NodeJS.ErrnoException;
  err.code = code;
  return err;
}

describe("collectStoryFiles manual walk", () => {
  const root = "walk-fixture";
  const subA = path.join(root, "sub-a");
  const subB = path.join(root, "sub-b");

  it.each(["ENOENT", "ENOTDIR"])(
    "skips a child that fails with %s and finishes the walk",
    (code) => {
      const fakeReaddir: ReadDir = (dir) => {
        if (dir === root) {
          return [
            fakeEntry("sub-a", "dir"),
            fakeEntry("sub-b", "dir"),
            fakeEntry("top.stories.tsx", "file"),
          ];
        }
        if (dir === subA) {
          throw errno(code);
        }
        if (dir === subB) {
          return [fakeEntry("deep.stories.ts", "file")];
        }
        return [];
      };

      expect(collectStoryFiles(root, fakeReaddir)).toEqual([
        path.join(subB, "deep.stories.ts"),
        path.join(root, "top.stories.tsx"),
      ]);
    }
  );

  it("propagates a child error that is not the vanishing-directory race", () => {
    const fakeReaddir: ReadDir = (dir) => {
      if (dir === root) {
        return [fakeEntry("sub-a", "dir")];
      }
      throw errno("EACCES");
    };

    expect(() => collectStoryFiles(root, fakeReaddir)).toThrow("EACCES");
  });

  it("propagates errors when the root itself throws", () => {
    const fakeReaddir: ReadDir = () => {
      throw errno("ENOENT");
    };

    expect(() =>
      collectStoryFiles(path.join(root, "missing"), fakeReaddir)
    ).toThrow("ENOENT");
  });

  it("never visits node_modules or dot-directory children", () => {
    const visited: string[] = [];
    const fakeReaddir: ReadDir = (dir) => {
      visited.push(dir);
      if (dir === root) {
        return [
          fakeEntry("node_modules", "dir"),
          fakeEntry(".hidden", "dir"),
          fakeEntry("src", "dir"),
          fakeEntry("a.stories.tsx", "file"),
        ];
      }
      if (dir === path.join(root, "src")) {
        return [fakeEntry("b.stories.ts", "file")];
      }
      return [];
    };

    collectStoryFiles(root, fakeReaddir);
    expect(visited).toEqual([root, path.join(root, "src")]);
  });
});

type WalkEntry = {
  name: string;
  isFile(): boolean;
  isDirectory(): boolean;
};

type ReadDir = (dir: string) => WalkEntry[];
