import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import ts from "typescript6";
import { afterAll, describe, expect, it } from "vitest";
import type { SyncedAgentSession } from "../../desktop/src/main/agent-sync/agent-session-sync-contract.js";
import { sumTokenUsage } from "../../desktop/src/main/session/session-usage-totals.js";

const REPO_ROOT = resolve(import.meta.dirname, "..", "..", "..");

const DESKTOP_SERVER_ROOT = `${join("apps", "desktop", "src", "server")}${sep}`;

const SESSION_FOLD_ENTRY = join(
  REPO_ROOT,
  "apps/desktop/src/main/session/session-usage-totals.ts"
);
const ATTRIBUTION_ENTRY = join(
  REPO_ROOT,
  "apps/desktop/src/main/agent-sync/agent-session-attribution.ts"
);
const SYNC_SOURCE_ENTRY = join(
  REPO_ROOT,
  "apps/desktop/src/main/agent-sync/agent-session-sync-source.ts"
);
const GIT_HELPERS = join(
  REPO_ROOT,
  "apps/desktop/src/server/operations/git-helpers.ts"
);

const STRIPPABLE_EXTENSIONS = [
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
];
const MODULE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts"];

function candidatePaths(specifier: string, fromDir: string): string[] {
  const base = resolve(fromDir, specifier);
  const stripped = STRIPPABLE_EXTENSIONS.find((extension) =>
    base.endsWith(extension)
  );
  const roots =
    stripped === undefined ? [base] : [base.slice(0, -stripped.length), base];

  return roots.flatMap((root) => [
    root,
    ...MODULE_EXTENSIONS.map((extension) => `${root}${extension}`),
    ...MODULE_EXTENSIONS.map((extension) => `${root}/index${extension}`),
  ]);
}

function resolveRelativeImport(
  specifier: string,
  fromFile: string
): string | null {
  return (
    candidatePaths(specifier, dirname(fromFile)).find(
      (candidate) => existsSync(candidate) && statSync(candidate).isFile()
    ) ?? null
  );
}

function staticEdgeSpecifier(node: ts.Node): string | null {
  if (!(ts.isImportDeclaration(node) || ts.isExportDeclaration(node))) {
    return null;
  }
  const specifier = node.moduleSpecifier;
  return specifier && ts.isStringLiteral(specifier) ? specifier.text : null;
}

function typePositionSpecifier(node: ts.Node): string | null {
  if (
    ts.isImportTypeNode(node) &&
    ts.isLiteralTypeNode(node.argument) &&
    ts.isStringLiteral(node.argument.literal)
  ) {
    return node.argument.literal.text;
  }
  if (
    ts.isImportEqualsDeclaration(node) &&
    ts.isExternalModuleReference(node.moduleReference) &&
    ts.isStringLiteral(node.moduleReference.expression)
  ) {
    return node.moduleReference.expression.text;
  }
  return null;
}

function dynamicImportSpecifier(node: ts.Node): string | null {
  if (
    ts.isCallExpression(node) &&
    node.expression.kind === ts.SyntaxKind.ImportKeyword &&
    node.arguments.length > 0 &&
    ts.isStringLiteralLike(node.arguments[0])
  ) {
    return node.arguments[0].text;
  }
  return null;
}

function moduleSpecifiersOf(file: string): string[] {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf-8"),
    ts.ScriptTarget.Latest,
    true
  );
  const specifiers: string[] = [];

  const visit = (node: ts.Node): void => {
    const specifier =
      staticEdgeSpecifier(node) ??
      typePositionSpecifier(node) ??
      dynamicImportSpecifier(node);
    if (specifier !== null) {
      specifiers.push(specifier);
    }
    ts.forEachChild(node, visit);
  };

  visit(source);
  return specifiers;
}

type ImportGraph = {
  files: Set<string>;
  unresolved: string[];
};

function walkImportGraph(entry: string): ImportGraph {
  const files = new Set<string>();
  const unresolved: string[] = [];
  const queue = [entry];

  while (queue.length > 0) {
    const current = queue.pop();
    if (current === undefined || files.has(current)) {
      continue;
    }
    files.add(current);
    for (const specifier of moduleSpecifiersOf(current)) {
      if (!specifier.startsWith(".")) {
        continue;
      }
      const resolved = resolveRelativeImport(specifier, current);
      if (resolved === null) {
        unresolved.push(`${relative(REPO_ROOT, current)} -> ${specifier}`);
      } else if (!files.has(resolved)) {
        queue.push(resolved);
      }
    }
  }

  return { files, unresolved };
}

function desktopServerTreeHits(graph: ImportGraph): string[] {
  return [...graph.files]
    .map((file) => relative(REPO_ROOT, file))
    .filter((file) => file.startsWith(DESKTOP_SERVER_ROOT))
    .sort();
}

describe("desktop session fold reachability from apps/api", () => {
  const fixtureRoot = mkdtempSync(join(tmpdir(), "fold-walker-"));

  afterAll(() => {
    rmSync(fixtureRoot, { recursive: true, force: true });
  });

  it("runs the desktop token-total fold from the API tier", () => {
    const session = {
      tokenUsageByModel: [
        {
          model: "claude-opus-4",
          inputTokens: 10,
          outputTokens: 3,
          cacheReadTokens: 5,
          cacheWriteTokens: 2,
          estimatedCostUsd: 0.25,
        },
        {
          model: "claude-sonnet-4",
          inputTokens: 4,
          outputTokens: 1,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
          estimatedCostUsd: null,
        },
      ],
    } as unknown as SyncedAgentSession;

    expect(sumTokenUsage(session)).toEqual({
      inputTokens: 14,
      outputTokens: 4,
      cacheReadTokens: 5,
      cacheWriteTokens: 2,
      estimatedCost: 0.25,
      costMeasuredMembers: 1,
      costMembers: 2,
    });
  });

  it("does not reach the Desktop server tree from the session fold", () => {
    const graph = walkImportGraph(SESSION_FOLD_ENTRY);

    expect(graph.unresolved).toEqual([]);
    expect(desktopServerTreeHits(graph)).toEqual([]);
  });

  it.each([
    ["attribution module", ATTRIBUTION_ENTRY],
    ["sync source above it", SYNC_SOURCE_ENTRY],
  ])(
    "reaches the Desktop server tree from the %s",
    (_label, entry) => {
      expect(desktopServerTreeHits(walkImportGraph(entry))).toContain(
        relative(REPO_ROOT, GIT_HELPERS)
      );
    },
    30_000
  );

  it("follows a dynamic import written as a template literal", () => {
    const entry = join(fixtureRoot, "entry.ts");
    const target = join(fixtureRoot, "target.ts");
    writeFileSync(
      entry,
      "export const load = () => import(`./target.js`);\n",
      "utf-8"
    );
    writeFileSync(target, "export const marker = 1;\n", "utf-8");

    const graph = walkImportGraph(entry);

    expect(graph.unresolved).toEqual([]);
    expect([...graph.files]).toContain(target);
  });
});
