import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AGENT_SESSION_COUNTED_STATUSES } from "@repo/api/src/types/agent-session-status-counts";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import ts from "typescript6";
import { beforeEach, describe, expect, it, type Mock, vi } from "vitest";
import { installDb } from "@/__tests__/support/agent-sessions/service.test-harness";
import { buildAgentSessionStatusCounts } from "./status-counts";

vi.mock("@repo/database", async () => {
  const { databaseModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return databaseModuleMock();
});

vi.mock("@repo/observability/telemetry/metrics", async () => {
  const { telemetryModuleMock } = await import(
    "@/__tests__/support/agent-sessions/service.test-mocks"
  );
  return telemetryModuleMock();
});

const HERE = dirname(fileURLToPath(import.meta.url));

const JS_SUFFIX = /\.js$/;

const ORGANIZATION_ID = "019f8008-1969-74f9-b056-99c13cca9a01";

describe("Sessions status counts (ISS-8858)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("counts every bucket and the total in ONE statement, and materialises no row", async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValue([{ total: 9, b0: 4, b1: 3, b2: 1 }]);
    const count = vi.fn();
    const findMany = vi.fn();
    installDb({ $queryRaw: queryRaw, sessionDetail: { count, findMany } });

    const counts = await buildAgentSessionStatusCounts({
      organizationId: ORGANIZATION_ID,
      filters: { quality: "all" },
    });

    expect(AGENT_SESSION_COUNTED_STATUSES).toEqual([
      SESSION_STATUS.ACTIVE,
      SESSION_STATUS.INACTIVE,
      SESSION_STATUS.ERROR,
    ]);
    expect(counts).toEqual({
      countsByStatus: {
        [SESSION_STATUS.ACTIVE]: 4,
        [SESSION_STATUS.INACTIVE]: 3,
        [SESSION_STATUS.ERROR]: 1,
      },
      total: 9,
    });
    expect(queryRaw).toHaveBeenCalledTimes(1);
    expect(findMany).not.toHaveBeenCalled();
    expect(count).not.toHaveBeenCalled();
    expect((withDb as unknown as { tx: Mock }).tx).not.toHaveBeenCalled();
    const [statement] = queryRaw.mock.calls[0] ?? [];
    for (const status of AGENT_SESSION_COUNTED_STATUSES) {
      expect(statement.values).toContain(status);
    }
    expect(statement.values).toContain(ORGANIZATION_ID);
  });

  it("keeps `projections.ts` out of the counts path's import graph", () => {
    const reached = collectReachableLocalModules([
      join(HERE, "status-counts.ts"),
      resolve(HERE, "..", "status-counts", "route.ts"),
    ]);

    expect(
      [...reached].filter((file) => file.endsWith("/projections.ts"))
    ).toEqual([]);
    expect(reached.size).toBeGreaterThan(5);
  });
});

function collectReachableLocalModules(entries: string[]): Set<string> {
  const seen = new Set<string>();
  const queue = [...entries];
  while (queue.length > 0) {
    const file = queue.pop();
    if (file === undefined || seen.has(file)) {
      continue;
    }
    seen.add(file);
    for (const specifier of collectImportSpecifiers(file)) {
      if (!specifier.startsWith(".")) {
        continue;
      }
      const resolved = resolveLocalModule(dirname(file), specifier);
      if (resolved !== null) {
        queue.push(resolved);
      }
    }
  }
  return seen;
}

function resolveLocalModule(fromDir: string, specifier: string): string | null {
  const base = resolve(fromDir, specifier.replace(JS_SUFFIX, ""));
  for (const candidate of [`${base}.ts`, join(base, "index.ts")]) {
    try {
      readFileSync(candidate, "utf8");
      return candidate;
    } catch {}
  }
  return null;
}

function collectImportSpecifiers(filePath: string): string[] {
  const source = ts.createSourceFile(
    filePath,
    readFileSync(filePath, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    }
    if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length > 0 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specifiers;
}
