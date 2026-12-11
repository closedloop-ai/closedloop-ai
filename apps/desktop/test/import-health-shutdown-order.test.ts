import assert from "node:assert/strict";
import { join } from "node:path";
import ts from "typescript6";
import { test } from "vitest";
import { forEachNode, parseTypeScriptFile } from "./helpers/ts-ast.js";

const RUNTIME_PATH = join(
  import.meta.dirname,
  "../src/main/dashboard/agent-capture-core.ts"
);

const CANCEL_MAINTENANCE = "cancelCollectorMaintenance";
const IMPORT_HEALTH = "importHealth";
const SHUTDOWN = "shutdown";

test("every teardown path stops the collectors BEFORE the final import-health flush (ISS-6336)", () => {
  const orderings = teardownAwaitOrderings();

  assert.equal(
    orderings.length,
    2,
    `expected the two teardown paths that await both ${CANCEL_MAINTENANCE}() and ${IMPORT_HEALTH}.${SHUTDOWN}(), found ${orderings.length}`
  );
  for (const ordering of orderings) {
    assert.deepEqual(
      ordering,
      [CANCEL_MAINTENANCE, `${IMPORT_HEALTH}.${SHUTDOWN}`],
      `a teardown path flushes import health before stopping the collectors, so a parse that fails while the pass winds down is dropped: got ${ordering.join(" then ")}`
    );
  }
});

function teardownAwaitOrderings(): string[][] {
  const source = parseTypeScriptFile(RUNTIME_PATH);
  const orderings: string[][] = [];
  forEachNode(source, (node) => {
    if (!(ts.isArrowFunction(node) || ts.isFunctionExpression(node))) {
      return;
    }
    const awaited = awaitedTeardownCalls(node.body);
    if (awaited.length === 2) {
      orderings.push(awaited);
    }
  });
  return orderings;
}

function awaitedTeardownCalls(body: ts.Node | undefined): string[] {
  if (!body) {
    return [];
  }
  const found: string[] = [];
  const walk = (node: ts.Node): void => {
    if (node !== body && isFunctionLike(node)) {
      return;
    }
    if (ts.isAwaitExpression(node) && ts.isCallExpression(node.expression)) {
      const name = calleeName(node.expression.expression);
      if (name !== null && !found.includes(name)) {
        found.push(name);
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(body);
  return found;
}

function isFunctionLike(node: ts.Node): boolean {
  return (
    ts.isArrowFunction(node) ||
    ts.isFunctionExpression(node) ||
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node)
  );
}

function calleeName(callee: ts.Expression): string | null {
  if (ts.isIdentifier(callee) && callee.text === CANCEL_MAINTENANCE) {
    return CANCEL_MAINTENANCE;
  }
  if (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    callee.expression.text === IMPORT_HEALTH &&
    callee.name.text === SHUTDOWN
  ) {
    return `${IMPORT_HEALTH}.${SHUTDOWN}`;
  }
  return null;
}
