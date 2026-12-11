import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript6";
import { describe, test } from "vitest";
import { SettingsStore } from "../src/main/settings/settings-store.js";
import { createTempDirManager } from "./helpers/temp-dir.js";
import {
  forEachNode,
  parseTypeScriptFile,
  propertyAccessPair,
  propertyInitializer,
} from "./helpers/ts-ast.js";

const DASHBOARD_RUNTIME_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "src",
  "main",
  "dashboard",
  "agent-capture-core.ts"
);
const START_TRIGGER = "startAttributionEvidenceResendTrigger";
const RUNTIME_TYPE = "AgentCaptureCore";

const { makeTempDir } = createTempDirManager("iss13483-settings-");

describe("ISS-13483 resend trigger wiring in the capture core", () => {
  test("starts the trigger over the db host store op and the runtime's resend state", () => {
    const source = parseTypeScriptFile(DASHBOARD_RUNTIME_PATH);

    const start = triggerStart(source);
    assert.ok(start, `${START_TRIGGER}(...) must be bound to a local`);
    assert.equal(
      hasShorthandProperty(start.options, "invokeStoreOp"),
      true,
      "the trigger must run the store op through the runtime's invokeStoreOp"
    );
    const state = propertyInitializer(start.options, "state");
    assert.ok(state, "the trigger must be passed state");
    assert.deepEqual(propertyAccessPair(state), {
      receiver: "options",
      member: "attributionEvidenceResendState",
    });
  });

  test("stops the trigger when the runtime closes", () => {
    const source = parseTypeScriptFile(DASHBOARD_RUNTIME_PATH);

    const start = triggerStart(source);
    assert.ok(start, `${START_TRIGGER}(...) must be bound to a local`);
    const runtime = runtimeDeclaration(source);
    assert.ok(runtime, `a local typed ${RUNTIME_TYPE} must be declared here`);
    const close = propertyInitializer(runtime, "close");
    assert.ok(close, "the runtime must expose close");
    assert.equal(
      callsIdentifier(close, start.binding),
      true,
      `close must call ${start.binding}()`
    );
  });
});

describe("ISS-13483 resend state in the settings store", () => {
  test("starts not queued and keeps queued across a reopen", () => {
    const dir = makeTempDir();
    const store = new SettingsStore({ cwd: dir, name: "settings" });
    assert.equal(store.getAttributionEvidenceResendEnqueued(), false);

    store.setAttributionEvidenceResendEnqueued();

    assert.equal(
      new SettingsStore({
        cwd: dir,
        name: "settings",
      }).getAttributionEvidenceResendEnqueued(),
      true
    );
  });
});

function triggerStart(
  source: ts.SourceFile
): { binding: string; options: ts.ObjectLiteralExpression } | undefined {
  let found:
    | { binding: string; options: ts.ObjectLiteralExpression }
    | undefined;
  forEachNode(source, (node) => {
    if (!(ts.isVariableDeclaration(node) && ts.isIdentifier(node.name))) {
      return;
    }
    const { initializer } = node;
    if (
      !(
        initializer &&
        ts.isCallExpression(initializer) &&
        ts.isIdentifier(initializer.expression) &&
        initializer.expression.text === START_TRIGGER
      )
    ) {
      return;
    }
    const [argument] = initializer.arguments;
    if (argument && ts.isObjectLiteralExpression(argument)) {
      found = { binding: node.name.text, options: argument };
    }
  });
  return found;
}

function hasShorthandProperty(
  options: ts.ObjectLiteralExpression,
  name: string
): boolean {
  return options.properties.some(
    (property) =>
      ts.isShorthandPropertyAssignment(property) && property.name.text === name
  );
}

function runtimeDeclaration(
  source: ts.SourceFile
): ts.VariableDeclaration | undefined {
  let declaration: ts.VariableDeclaration | undefined;
  forEachNode(source, (node) => {
    if (!ts.isVariableDeclaration(node)) {
      return;
    }
    const { type } = node;
    if (
      type &&
      ts.isTypeReferenceNode(type) &&
      ts.isIdentifier(type.typeName) &&
      type.typeName.text === RUNTIME_TYPE
    ) {
      declaration = node;
    }
  });
  return declaration;
}

function callsIdentifier(root: ts.Node, name: string): boolean {
  let found = false;
  forEachNode(root, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === name
    ) {
      found = true;
    }
  });
  return found;
}
