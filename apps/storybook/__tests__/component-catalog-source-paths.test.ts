import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript6";
import { describe, expect, it } from "vitest";
import {
  appComponentCatalog,
  appCoreComponentCatalog,
  designSystemComponentCatalog,
  desktopComponentCatalog,
  type StorybookCatalogEntry,
} from "../../../packages/design-system/storybook/component-catalog";
import {
  storybookBaselineRoot,
  storybookVersionedRoot,
} from "../story-group-order";

const REPO_ROOT = path.resolve(import.meta.dirname, "../../..");
const CATALOG_SOURCE = path.join(
  REPO_ROOT,
  "packages/design-system/storybook/component-catalog.ts"
);

const CATALOGS: ReadonlyArray<
  readonly [string, readonly StorybookCatalogEntry[]]
> = [
  ["designSystemComponentCatalog", designSystemComponentCatalog],
  ["appComponentCatalog", appComponentCatalog],
  ["appCoreComponentCatalog", appCoreComponentCatalog],
  ["desktopComponentCatalog", desktopComponentCatalog],
];

const TRANSITIVELY_COVERED = "storybookComponentCatalog";

const NON_CATALOG_ARRAY_EXPORT = "canonicalStorybookLevels";

const ALL_ENTRIES = CATALOGS.flatMap(([catalog, entries]) =>
  entries.map((entry) => ({ catalog, entry }))
);

describe("component-catalog sourcePath resolution", () => {
  it("covers every catalog the module exports", () => {
    const exported = exportedCatalogNames();
    const covered = new Set([
      ...CATALOGS.map(([name]) => name),
      TRANSITIVELY_COVERED,
    ]);

    expect(exported.length).toBeGreaterThan(0);
    expect(
      exported.filter((name) => !covered.has(name)),
      "add the new catalog to CATALOGS above, or explain why it is covered transitively"
    ).toEqual([]);
    expect(
      [...covered].filter((name) => !exported.includes(name)),
      "a catalog this file names no longer exists — its assertions are now checking nothing"
    ).toEqual([]);
  });

  it.each(CATALOGS)("%s is populated", (_catalog, entries) => {
    expect(Array.isArray(entries)).toBe(true);
    expect(entries.length).toBeGreaterThan(0);
  });

  it("resolves every sourcePath to a real file on disk", () => {
    const missing: string[] = [];

    for (const { catalog, entry } of ALL_ENTRIES) {
      const absolute = path.join(REPO_ROOT, entry.sourcePath);
      let stats: ReturnType<typeof statSync> | null = null;
      try {
        stats = statSync(absolute);
      } catch {
        missing.push(
          `${catalog}/${entry.id}: sourcePath "${entry.sourcePath}" does not exist`
        );
        continue;
      }
      if (!stats.isFile()) {
        missing.push(
          `${catalog}/${entry.id}: sourcePath "${entry.sourcePath}" is not a file`
        );
      }
    }

    expect(
      missing,
      "a catalog entry pointing at a moved or deleted component renders a dead source link in Storybook and misroutes anyone reading the catalog for where a component lives — re-run `pnpm -C apps/storybook run catalog:sync`"
    ).toEqual([]);
  });

  it("matches every sourcePath segment with exact case", () => {
    const miscased: string[] = [];

    for (const { catalog, entry } of ALL_ENTRIES) {
      const absolute = path.join(REPO_ROOT, entry.sourcePath);
      if (!existsSync(absolute)) {
        continue;
      }
      const badSegment = firstMiscasedSegment(entry.sourcePath);
      if (badSegment !== null) {
        miscased.push(
          `${catalog}/${entry.id}: sourcePath "${entry.sourcePath}" differs in case from the file on disk at segment "${badSegment}"`
        );
      }
    }

    expect(
      miscased,
      "macOS resolves a wrong-case path and Linux CI does not, so a miscased sourcePath ships green from a laptop and breaks the catalog's source links in CI"
    ).toEqual([]);
  });

  it("keeps every sourcePath repo-relative and POSIX", () => {
    const malformed = ALL_ENTRIES.filter(
      ({ entry }) =>
        path.isAbsolute(entry.sourcePath) || entry.sourcePath.includes("\\")
    ).map(
      ({ catalog, entry }) => `${catalog}/${entry.id}: "${entry.sourcePath}"`
    );

    expect(
      malformed,
      "sourcePath is joined against the repo root by every consumer; an absolute or Windows-separated path escapes that join"
    ).toEqual([]);
  });
});

describe("component-catalog storyTitle composition", () => {
  it("composes every storyTitle from its own section, version and pathSegments", () => {
    const drifted: string[] = [];

    for (const { catalog, entry } of ALL_ENTRIES) {
      const root = entry.version
        ? storybookVersionedRoot(entry.level, entry.version)
        : storybookBaselineRoot(entry.level);
      const composed = [
        root,
        ...entry.pathSegments,
        ...(entry.level === "Patterns" ? [] : [entry.label]),
      ].join("/");
      if (entry.storyTitle !== composed) {
        drifted.push(
          `${catalog}/${entry.id}: storyTitle "${entry.storyTitle}" but section + pathSegments + label compose "${composed}"`
        );
      }
    }

    expect(drifted).toEqual([]);
  });
});

function firstMiscasedSegment(sourcePath: string): string | null {
  let cursor = REPO_ROOT;
  for (const segment of sourcePath.split("/")) {
    let siblings: string[];
    try {
      siblings = readdirSync(cursor);
    } catch {
      return null;
    }
    if (!siblings.includes(segment)) {
      return segment;
    }
    cursor = path.join(cursor, segment);
  }
  return null;
}

function exportedCatalogNames(): string[] {
  const source = ts.createSourceFile(
    CATALOG_SOURCE,
    readFileSync(CATALOG_SOURCE, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
  const names: string[] = [];
  for (const statement of source.statements) {
    if (
      !(
        ts.isVariableStatement(statement) &&
        statement.modifiers?.some(
          (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword
        )
      )
    ) {
      continue;
    }
    for (const declaration of statement.declarationList.declarations) {
      const initializer = unwrapAssertions(declaration.initializer);
      if (
        ts.isIdentifier(declaration.name) &&
        declaration.name.text !== NON_CATALOG_ARRAY_EXPORT &&
        initializer &&
        ts.isArrayLiteralExpression(initializer)
      ) {
        names.push(declaration.name.text);
      }
    }
  }
  return names;
}

function unwrapAssertions(
  node: ts.Expression | undefined
): ts.Expression | undefined {
  let current = node;
  while (
    current &&
    (ts.isAsExpression(current) || ts.isSatisfiesExpression(current))
  ) {
    current = current.expression;
  }
  return current;
}
