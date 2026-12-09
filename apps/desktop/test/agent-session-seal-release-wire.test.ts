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

test("the capture core hands the runtime's seal option to the CollectorManager", () => {
  const source = parseTypeScriptFile(RUNTIME_PATH);
  let wired = false;
  forEachNode(source, (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "onSessionSealed" &&
      ts.isPropertyAccessExpression(node.initializer) &&
      node.initializer.name.text === "onLocalSessionSealed"
    ) {
      wired = true;
    }
  });
  assert.ok(
    wired,
    "agent-capture-core.ts must pass options.onLocalSessionSealed as the CollectorManager's onSessionSealed"
  );
});

test("the capture host options point the seal option at the session lane", () => {
  const source = parseTypeScriptFile(HOST_OPTIONS_PATH);
  let wired = false;
  forEachNode(source, (node) => {
    if (
      !(
        ts.isPropertyAssignment(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === "onLocalSessionSealed"
      )
    ) {
      return;
    }
    forEachNode(node.initializer, (inner) => {
      if (
        ts.isCallExpression(inner) &&
        ts.isPropertyAccessExpression(inner.expression) &&
        inner.expression.name.text === "noteSessionSealed" &&
        inner.expression.expression.getText(source).endsWith("agentSessionSync")
      ) {
        wired = true;
      }
    });
  });
  assert.ok(
    wired,
    "buildAgentCaptureHostOptions must map onLocalSessionSealed to agentSessionSync.noteSessionSealed()"
  );
});
