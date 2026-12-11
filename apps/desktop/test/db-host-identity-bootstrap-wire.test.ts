import assert from "node:assert/strict";
import { join } from "node:path";
import ts from "typescript6";
import { test } from "vitest";
import { forEachNode, parseTypeScriptFile } from "./helpers/ts-ast.js";

const HOST_OPTIONS_PATH = join(
  import.meta.dirname,
  "../src/main/dashboard/agent-capture-host-options.ts"
);

test("the capture host options POINT the db-host identity option at a real source", () => {
  const source = parseTypeScriptFile(HOST_OPTIONS_PATH);
  let wired = false;
  forEachNode(source, (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "subscribeUserIdentityChanged" &&
      readsDepNamed(node.initializer, "subscribeUserIdentityChanged")
    ) {
      wired = true;
    }
  });
  assert.ok(
    wired,
    "buildAgentCaptureHostOptions must map subscribeUserIdentityChanged to deps.subscribeUserIdentityChanged — an unwired option leaves the db host on its boot snapshot, which is null by construction on a cold start"
  );
});

function readsDepNamed(root: ts.Node, name: string): boolean {
  let found = false;
  forEachNode(root, (node) => {
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "deps" &&
      node.name.text === name
    ) {
      found = true;
    }
  });
  return found;
}

const CAPTURE_HOSTS = [
  "../src/main/dashboard/agent-dashboard-runtime-bootstrap.ts",
  "../src/daemon/daemon-capture.ts",
];

test("both capture hosts build their options from the shared host options", () => {
  for (const relative of CAPTURE_HOSTS) {
    let spreads = false;
    forEachNode(
      parseTypeScriptFile(join(import.meta.dirname, relative)),
      (node) => {
        if (
          ts.isSpreadAssignment(node) &&
          ts.isCallExpression(node.expression) &&
          ts.isIdentifier(node.expression.expression) &&
          node.expression.expression.text === "buildAgentCaptureHostOptions"
        ) {
          spreads = true;
        }
      }
    );
    assert.ok(
      spreads,
      `${relative} must spread buildAgentCaptureHostOptions(...) into its capture options; without it every wire pinned above is unreachable from that host`
    );
  }
});
