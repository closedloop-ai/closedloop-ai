import assert from "node:assert/strict";
import { join } from "node:path";
import ts from "typescript6";
import { test } from "vitest";
import { forEachNode, parseTypeScriptFile } from "./helpers/ts-ast.js";

const RUNTIME_PATH = join(
  import.meta.dirname,
  "../src/main/dashboard/agent-capture-core.ts"
);
const HOST_OPTIONS_PATH = join(
  import.meta.dirname,
  "../src/main/dashboard/agent-capture-host-options.ts"
);

test("the collector import's post-write emit TEES into the sync pump", () => {
  assert.ok(
    callsMethodNamed(parseTypeScriptFile(RUNTIME_PATH), {
      method: "onLocalSessionDataChanged",
    }),
    "agent-capture-core.ts must call options.onLocalSessionDataChanged() from the CollectorManager emit — it is the work-arrival signal the event-driven lane runs on"
  );
});

test("the capture host options POINT that tee at the sync service's pump", () => {
  const source = parseTypeScriptFile(HOST_OPTIONS_PATH);
  let wired = false;
  forEachNode(source, (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "onLocalSessionDataChanged" &&
      callsMethodNamed(node.initializer, {
        method: "notifyLocalSessionActivity",
      })
    ) {
      wired = true;
    }
  });
  assert.ok(
    wired,
    "buildAgentCaptureHostOptions must map onLocalSessionDataChanged to agentSessionSync.notifyLocalSessionActivity() — an unwired option leaves the pump permanently untriggered"
  );
});

test("projection readiness refreshes both session upload lanes", () => {
  const source = parseTypeScriptFile(HOST_OPTIONS_PATH);
  let refreshesSessionLane = false;
  let refreshesInvocationLane = false;
  forEachNode(source, (node) => {
    if (
      !(ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) ||
      node.name.text !== "onInitialSessionProjectionReady"
    ) {
      return;
    }
    forEachNode(node.initializer, (inner) => {
      if (
        !(
          ts.isCallExpression(inner) &&
          ts.isPropertyAccessExpression(inner.expression)
        ) ||
        inner.expression.name.text !== "refresh"
      ) {
        return;
      }
      const receiver = inner.expression.expression.getText(source);
      refreshesSessionLane ||= receiver.endsWith("agentSessionSync");
      refreshesInvocationLane ||= receiver.endsWith(
        "agentComponentInvocationSync"
      );
    });
  });

  assert.ok(
    refreshesSessionLane && refreshesInvocationLane,
    "opening projection readiness must refresh both lanes because each stops its timer and drops work signals while readiness is false"
  );
});

function callsMethodNamed(root: ts.Node, options: { method: string }): boolean {
  let found = false;
  forEachNode(root, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === options.method
    ) {
      found = true;
    }
  });
  return found;
}
