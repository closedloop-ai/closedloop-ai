import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import ts from "typescript6";
import { describe, expect, it } from "vitest";

const POINTER_PROPERTY_NAMES = new Set([
  "currentPullRequestDetail",
  "currentPullRequestDetailId",
  "isCurrent",
]);

const HYDRATE_CLAUSE_NAMES = new Set(["select", "include"]);

const HYDRATE_SHAPE_SUFFIXES = ["Select", "Include"];

const OWNING_MODULES = new Set([
  "apps/api/app/branches/branch-canonical-pull-request.ts",
  "apps/api/app/branches/branch-canonical-pull-request-cloud.ts",
]);

const SCAN_TIMEOUT_MS = 60_000;

const API_ROOT = join(import.meta.dirname, "..");
const REPO_ROOT = join(API_ROOT, "..", "..");

const UNMIGRATED_POINTER_READS: Readonly<Record<string, number>> = {
  "apps/api/app/agent-sessions/service/artifact-links/pull-request-base-branch.ts": 2,
  "apps/api/app/agent-sessions/service/session-pr-status.ts": 2,
  "apps/api/app/artifact-links/link-projections.ts": 3,
  "apps/api/app/artifact-links/linked-branch-service.ts": 1,
  "apps/api/app/branches/branch-compatibility-resolver.ts": 1,
  "apps/api/app/branches/branch-provider-fallback-service.ts": 1,
  "apps/api/app/branches/branch-pull-request-authority-refresh.ts": 1,
  "apps/api/app/branches/branch-read-service/canonical-projection.ts": 2,
  "apps/api/app/branches/branch-refresh-support.ts": 1,
  "apps/api/app/branches/branch-remote-evidence.ts": 1,
  "apps/api/app/branches/branch-service.ts": 6,
  "apps/api/app/branches/github-projection-writer.ts": 6,
  "apps/api/app/branches/pull-request-branch-relink.ts": 4,
  "apps/api/app/branches/pull-request-current-promotion.ts": 6,
  "apps/api/app/branches/pull-request-provider-identity.ts": 2,
  "apps/api/app/cron/reconcile-pull-requests/delivery-coverage-metrics.ts": 1,
  "apps/api/app/cron/reconcile-pull-requests/delivery-coverage-predicate.ts": 1,
  "apps/api/app/cron/reconcile-pull-requests/repo-reconciler.ts": 1,
  "apps/api/app/integrations/github/backfill-projection-writer.ts": 2,
  // #10286 (ISS-14848) moved both reads here, verbatim, out of
  // backfill-service.ts: a relocation, not a new consumer.
  "apps/api/app/integrations/github/backfill-target-pull-requests.ts": 2,
  "apps/api/app/integrations/github/service/repository-artifact-relink.ts": 17,
  "apps/api/app/integrations/github/sync-service.ts": 6,
  "apps/api/app/webhooks/github/handlers/check-run-handler.ts": 2,
  "apps/api/app/webhooks/github/handlers/pr-comment-context.ts": 1,
  "apps/api/app/webhooks/github/handlers/pull-request-handler.ts": 9,
  "apps/api/app/webhooks/github/handlers/pull-request-lifecycle-decision.ts": 2,
};

describe("branch current-PR pointer inventory (ISS-8521)", () => {
  it("scans production source while excluding disposable test-run caches", () => {
    const root = mkdtempSync(join(tmpdir(), "pointer-inventory-"));
    try {
      mkdirSync(join(root, ".cache"));
      const source = join(root, "production.ts");
      writeFileSync(source, "const pointer = row.isCurrent;");
      writeFileSync(
        join(root, ".cache", "entry.ts"),
        "const fixture = row.isCurrent;"
      );
      expect(collectScannedFiles(root, [])).toEqual([source]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  it(
    "pins every production read still resolving through the pointer",
    () => {
      expect(scanUnmigratedPointerReads()).toEqual(UNMIGRATED_POINTER_READS);
    },
    SCAN_TIMEOUT_MS
  );

  it("counts a pointer read written in any of the shapes TypeScript allows", () => {
    expect(
      countPointerReadsInSource("dotted.ts", "const a = row.isCurrent;")
    ).toBe(1);
    expect(
      countPointerReadsInSource("destructured.ts", "const { isCurrent } = row;")
    ).toBe(1);
    expect(
      countPointerReadsInSource(
        "renamed.ts",
        "const { currentPullRequestDetailId: id } = row;"
      )
    ).toBe(1);
    expect(
      countPointerReadsInSource("indexed.ts", 'const a = row["isCurrent"];')
    ).toBe(1);
    expect(
      countPointerReadsInSource(
        "nested.ts",
        "const a = row.branch.currentPullRequestDetail;"
      )
    ).toBe(1);
    expect(
      countPointerReadsInSource("quoted.ts", 'const { "isCurrent": c } = row;')
    ).toBe(1);
    expect(
      countPointerReadsInSource(
        "computed.ts",
        'const { ["isCurrent"]: c } = row;'
      )
    ).toBe(1);
    expect(
      countPointerReadsInSource(
        "where.ts",
        "const q = { where: { isCurrent: true } };"
      )
    ).toBe(1);
    expect(
      countPointerReadsInSource(
        "data.ts",
        "const q = { data: { currentPullRequestDetailId: id } };"
      )
    ).toBe(1);
    expect(
      countPointerReadsInSource(
        "select.ts",
        "const q = { select: { isCurrent: true } };"
      )
    ).toBe(0);
    expect(
      countPointerReadsInSource(
        "satisfies.ts",
        "const hydrate = { isCurrent: true } satisfies Prisma.PullRequestDetailSelect;"
      )
    ).toBe(0);
    expect(
      countPointerReadsInSource(
        "hoisted.ts",
        "const branchDetailSelect = { isCurrent: true } as const;"
      )
    ).toBe(0);
    expect(
      countPointerReadsInSource("unrelated.ts", "const a = row.someOtherField;")
    ).toBe(0);
  });

  it("scans production .tsx, not only .ts", () => {
    expect(isScannedSource("apps/api/app/layout.tsx")).toBe(true);
    expect(isScannedSource("apps/api/lib/thing.ts")).toBe(true);
    expect(isScannedSource("apps/api/app/thing.test.tsx")).toBe(false);
    expect(isScannedSource("apps/api/lib/thing.test.ts")).toBe(false);
    expect(isScannedSource("apps/api/app/route.js")).toBe(false);
  });
});

function countPointerReadsInSource(fileName: string, text: string): number {
  const sourceFile = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true
  );
  let count = 0;
  const visit = (node: ts.Node): void => {
    if (isPointerRead(node)) {
      count += 1;
    }
    ts.forEachChild(node, visit);
  };
  ts.forEachChild(sourceFile, visit);
  return count;
}

function isPointerRead(node: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(node)) {
    return isPointerName(propertyKeyText(node.name));
  }
  if (ts.isBindingElement(node)) {
    return isPointerName(propertyKeyText(node.propertyName ?? node.name));
  }
  if (
    ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression)
  ) {
    return POINTER_PROPERTY_NAMES.has(node.argumentExpression.text);
  }
  if (ts.isPropertyAssignment(node)) {
    return isPointerName(propertyKeyText(node.name)) && !isHydrateClause(node);
  }
  return false;
}

function isPointerName(key: string | undefined): boolean {
  return key !== undefined && POINTER_PROPERTY_NAMES.has(key);
}

function propertyKeyText(name: ts.Node): string | undefined {
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) {
    return name.text;
  }
  if (
    ts.isComputedPropertyName(name) &&
    ts.isStringLiteralLike(name.expression)
  ) {
    return name.expression.text;
  }
  return undefined;
}

function isHydrateClause(node: ts.Node): boolean {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (ts.isPropertyAssignment(current)) {
      const key = propertyKeyText(current.name);
      return key !== undefined && HYDRATE_CLAUSE_NAMES.has(key);
    }
    if (
      (ts.isSatisfiesExpression(current) || ts.isAsExpression(current)) &&
      namesHydrateShape(current.type.getText())
    ) {
      return true;
    }
    if (
      ts.isVariableDeclaration(current) &&
      namesHydrateShape(current.name.getText())
    ) {
      return true;
    }
    current = current.parent;
  }
  return false;
}

function namesHydrateShape(text: string): boolean {
  return HYDRATE_SHAPE_SUFFIXES.some((suffix) => text.endsWith(suffix));
}

function collectScannedFiles(dir: string, found: string[]): string[] {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (
      entry === "node_modules" ||
      entry === ".next" ||
      entry === ".cache" ||
      entry === "__tests__"
    ) {
      continue;
    }
    if (statSync(path).isDirectory()) {
      collectScannedFiles(path, found);
    } else if (isScannedSource(path)) {
      found.push(path);
    }
  }
  return found;
}

function isScannedSource(path: string): boolean {
  if (path.endsWith(".test.ts") || path.endsWith(".test.tsx")) {
    return false;
  }
  return path.endsWith(".ts") || path.endsWith(".tsx");
}

function scanUnmigratedPointerReads(): Record<string, number> {
  const inventory: Record<string, number> = {};
  for (const absolute of collectScannedFiles(API_ROOT, [])) {
    const file = relative(REPO_ROOT, absolute).split(sep).join("/");
    if (OWNING_MODULES.has(file) || file.startsWith("apps/api/scripts/")) {
      continue;
    }
    const count = countPointerReadsInSource(
      file,
      readFileSync(absolute, "utf8")
    );
    if (count > 0) {
      inventory[file] = count;
    }
  }
  return inventory;
}
