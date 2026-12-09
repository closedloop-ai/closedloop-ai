import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript6";
import { test } from "vitest";
import {
  forEachNode,
  parseTypeScriptFile,
  propertyAccessPair,
  propertyInitializer,
} from "./helpers/ts-ast.js";

const SOURCE_ROOT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "src",
  "main"
);
const DASHBOARD_RUNTIME_PATH = path.join(
  SOURCE_ROOT,
  "dashboard",
  "agent-capture-core.ts"
);
const TRANSCRIPT_SYNC_FACTORY_PATH = path.join(
  SOURCE_ROOT,
  "transcript-sync",
  "desktop-transcript-sync-factory.ts"
);

const TRACKER_FACTORY = "installImportHealthTracking";
const COLLECTOR_MANAGER = "CollectorManager";
const RUNTIME_TYPE = "AgentCaptureCore";
const WATCH_LOST_OPTION = "onWatchLost";
const WATCH_LOST_SINK = "noteWatchLost";
const MATERIALIZE_SINK = "noteMaterializeOutcome";
const RUNTIME_ACCESSOR = "getAgentDashboardRuntime";

test("ISS-8600: the dashboard runtime hands CollectorManager the tracker's watch-lost sink", () => {
  const source = parseTypeScriptFile(DASHBOARD_RUNTIME_PATH);

  const tracker = trackerBindingName(source);
  assert.ok(tracker, `${TRACKER_FACTORY} must be bound to a local`);

  const managerOptions = collectorManagerOptions(source);
  assert.ok(managerOptions, `${COLLECTOR_MANAGER} must be constructed here`);

  const sink = propertyInitializer(managerOptions, WATCH_LOST_OPTION);
  assert.ok(sink, `${COLLECTOR_MANAGER} must be passed ${WATCH_LOST_OPTION}`);
  assert.deepEqual(propertyAccessPair(sink), {
    receiver: tracker,
    member: WATCH_LOST_SINK,
  });
});

test("ISS-8600: the dashboard runtime exposes the tracker's materialize sink", () => {
  const source = parseTypeScriptFile(DASHBOARD_RUNTIME_PATH);

  const tracker = trackerBindingName(source);
  assert.ok(tracker, `${TRACKER_FACTORY} must be bound to a local`);

  const runtime = runtimeDeclaration(source);
  assert.ok(runtime, `a local typed ${RUNTIME_TYPE} must be declared here`);

  const sink = propertyInitializer(runtime, MATERIALIZE_SINK);
  assert.ok(sink, `the runtime must expose ${MATERIALIZE_SINK}`);
  assert.deepEqual(propertyAccessPair(sink), {
    receiver: tracker,
    member: MATERIALIZE_SINK,
  });
});

test("ISS-8600: the transcript-sync factory reads the materialize sink off the runtime accessor", () => {
  const source = parseTypeScriptFile(TRANSCRIPT_SYNC_FACTORY_PATH);

  const sink = propertyInitializer(source, MATERIALIZE_SINK);
  assert.ok(sink, `the sweep must be passed ${MATERIALIZE_SINK}`);

  assert.equal(
    callsMember(sink, RUNTIME_ACCESSOR),
    true,
    `${MATERIALIZE_SINK} must resolve the runtime through ${RUNTIME_ACCESSOR}()`
  );
  assert.equal(
    callsMember(sink, MATERIALIZE_SINK),
    true,
    `${MATERIALIZE_SINK} must call the runtime's own sink`
  );
});

function trackerBindingName(source: ts.SourceFile): string | undefined {
  let binding: string | undefined;
  forEachNode(source, (node) => {
    if (!(ts.isVariableDeclaration(node) && ts.isIdentifier(node.name))) {
      return;
    }
    const { initializer } = node;
    if (
      initializer &&
      ts.isCallExpression(initializer) &&
      ts.isIdentifier(initializer.expression) &&
      initializer.expression.text === TRACKER_FACTORY
    ) {
      binding = node.name.text;
    }
  });
  return binding;
}

function collectorManagerOptions(
  source: ts.SourceFile
): ts.ObjectLiteralExpression | undefined {
  let options: ts.ObjectLiteralExpression | undefined;
  forEachNode(source, (node) => {
    if (
      !(ts.isNewExpression(node) && ts.isIdentifier(node.expression)) ||
      node.expression.text !== COLLECTOR_MANAGER
    ) {
      return;
    }
    const [argument] = node.arguments ?? [];
    if (argument && ts.isObjectLiteralExpression(argument)) {
      options = argument;
    }
  });
  return options;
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

function callsMember(root: ts.Node, member: string): boolean {
  let found = false;
  forEachNode(root, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      node.expression.name.text === member
    ) {
      found = true;
    }
  });
  return found;
}

test("ISS-14810 the maintenance parser reports failures through the capture core's import-health tracker", () => {
  const source = parseTypeScriptFile(DASHBOARD_RUNTIME_PATH);
  const tracker = trackerBindingName(source);
  assert.ok(tracker);
  let sink: ts.Expression | undefined;
  forEachNode(source, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "createPostBootMaintenance"
    ) {
      const [options] = node.arguments;
      if (options) {
        sink = propertyInitializer(options, "onIngestFailure");
      }
    }
  });
  assert.ok(sink, "the maintenance chain receives its reporting sink");
  let forwardsToTracker = false;
  forEachNode(sink, (node) => {
    if (ts.isCallExpression(node)) {
      const pair = propertyAccessPair(node.expression);
      if (pair?.receiver === tracker && pair.member === "noteIngestFailure") {
        forwardsToTracker = true;
      }
    }
  });
  assert.equal(forwardsToTracker, true);
});
