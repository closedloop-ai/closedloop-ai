import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript6";
import { test } from "vitest";
import { e2eBootImportAbandonPasses } from "../src/main/collectors/engine/e2e-boot-import-abandon-seam.js";
import { isE2eParseQuarantineEnabled } from "../src/main/collectors/engine/e2e-parse-quarantine-seam.js";
import {
  forEachNode,
  parseTypeScriptFile,
  propertyAccessPair,
  propertyInitializer,
} from "./helpers/ts-ast.js";

const DASHBOARD_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "src",
  "main",
  "dashboard"
);
const SHELL_PATH = path.join(
  DASHBOARD_DIR,
  "agent-dashboard-design-system-runtime.ts"
);
const CORE_PATH = path.join(DASHBOARD_DIR, "agent-capture-core.ts");

const ELECTRON_MODULE = "electron";
const PACKAGING_SIGNAL = { receiver: "app", member: "isPackaged" };
const GATE_ARITY = 2;
const INJECTED_SIGNAL = { receiver: "deps", member: "isPackaged" };
const CORE_FACTORY = "createAgentCaptureCore";
const COMPOSITION_ROOT = "createAgentDashboardDesignSystemRuntime";
const PACKAGING_GATED_SEAMS = [
  isE2eParseQuarantineEnabled,
  e2eBootImportAbandonPasses,
];

const SHELL_SOURCE = parseTypeScriptFile(SHELL_PATH);
const CORE_SOURCE = parseTypeScriptFile(CORE_PATH);

for (const seam of PACKAGING_GATED_SEAMS) {
  test(`ISS-10110: the capture core gates ${seam.name} on the injected signal`, () => {
    const root = factoryDeclaration(CORE_SOURCE, CORE_FACTORY);
    assert.ok(root, `${CORE_FACTORY} must be declared at ${CORE_PATH}`);

    const calls = callArgumentsOf(root, seam.name);

    assert.equal(
      calls.length,
      1,
      `${seam.name} must be called exactly once inside ${CORE_FACTORY}`
    );

    assert.equal(
      nonCallUsesOf(CORE_SOURCE, seam.name),
      0,
      `${seam.name} must only ever be CALLED — a re-binding, an alias, or a by-reference pass carries a call this suite cannot count`
    );

    const [args] = calls;
    assert.equal(
      args.length,
      GATE_ARITY,
      `${seam.name} must be passed both gate dimensions`
    );
    assert.deepEqual(
      propertyAccessPair(args[GATE_ARITY - 1]),
      INJECTED_SIGNAL,
      `${seam.name} must be gated on ${INJECTED_SIGNAL.receiver}.${INJECTED_SIGNAL.member}, not a literal`
    );
  });
}

test("ISS-13452: the `deps` those gates read is the core factory's own parameter", () => {
  const root = factoryDeclaration(CORE_SOURCE, CORE_FACTORY);
  assert.ok(root, `${CORE_FACTORY} must be declared at ${CORE_PATH}`);

  assert.equal(
    root.parameters.some(
      (parameter) =>
        ts.isIdentifier(parameter.name) &&
        parameter.name.text === INJECTED_SIGNAL.receiver
    ),
    true,
    `${CORE_FACTORY} must take ${INJECTED_SIGNAL.receiver} as a parameter`
  );
  assert.ok(root.body, `${CORE_FACTORY} must have a body`);
  assert.equal(
    localBindingNames(root.body).has(INJECTED_SIGNAL.receiver),
    false,
    `${CORE_FACTORY} must not re-bind ${INJECTED_SIGNAL.receiver} — a local of that name shadows the injected signal`
  );
});

test("ISS-13452: the composition root injects app.isPackaged into the capture core", () => {
  const root = factoryDeclaration(SHELL_SOURCE, COMPOSITION_ROOT);
  assert.ok(root, `${COMPOSITION_ROOT} must be declared at ${SHELL_PATH}`);

  const calls = callArgumentsOf(root, CORE_FACTORY);
  assert.equal(
    calls.length,
    1,
    `${CORE_FACTORY} must be called exactly once inside ${COMPOSITION_ROOT}`
  );
  assert.equal(
    nonCallUsesOf(SHELL_SOURCE, CORE_FACTORY),
    0,
    `${CORE_FACTORY} must only ever be CALLED — an alias carries a call this suite cannot count`
  );

  const deps = calls[0][1];
  assert.ok(
    deps && ts.isObjectLiteralExpression(deps),
    `${CORE_FACTORY} must be passed its deps as an object literal`
  );
  assert.equal(
    deps.properties.some((property) => ts.isSpreadAssignment(property)),
    false,
    `${CORE_FACTORY}'s deps must not spread — it can override ${INJECTED_SIGNAL.member}`
  );
  const signal = propertyInitializer(deps, INJECTED_SIGNAL.member);
  assert.ok(signal, `${CORE_FACTORY} must be passed ${INJECTED_SIGNAL.member}`);
  assert.deepEqual(
    propertyAccessPair(signal),
    PACKAGING_SIGNAL,
    `${INJECTED_SIGNAL.member} must be ${PACKAGING_SIGNAL.receiver}.${PACKAGING_SIGNAL.member}, not a literal`
  );
});

test("ISS-10110: the `app` the composition root reads is Electron's own, not a local stand-in", () => {
  const root = factoryDeclaration(SHELL_SOURCE, COMPOSITION_ROOT);
  assert.ok(root, `${COMPOSITION_ROOT} must be declared at ${SHELL_PATH}`);

  const electronNames = namedImports(SHELL_SOURCE)
    .filter((binding) => binding.module === ELECTRON_MODULE)
    .map((binding) => binding.name);

  assert.equal(
    electronNames.includes(PACKAGING_SIGNAL.receiver),
    true,
    `${PACKAGING_SIGNAL.receiver} must be imported from "${ELECTRON_MODULE}", got [${electronNames.join(", ")}]`
  );

  assert.equal(
    localBindingNames(root).has(PACKAGING_SIGNAL.receiver),
    false,
    `${COMPOSITION_ROOT} must not re-bind ${PACKAGING_SIGNAL.receiver} — a local of that name shadows Electron's`
  );
});

test("ISS-10110: the gate callees are the imported seams, not local stand-ins", () => {
  const root = factoryDeclaration(CORE_SOURCE, CORE_FACTORY);
  assert.ok(root, `${CORE_FACTORY} must be declared at ${CORE_PATH}`);

  const importedNames = new Set(
    namedImports(CORE_SOURCE).map((binding) => binding.name)
  );
  const localNames = localBindingNames(root);

  for (const seam of PACKAGING_GATED_SEAMS) {
    assert.equal(
      importedNames.has(seam.name),
      true,
      `${seam.name} must be import-bound at the capture core's module, not defined there`
    );
    assert.equal(
      localNames.has(seam.name),
      false,
      `${CORE_FACTORY} must not re-bind ${seam.name} — a local of that name shadows the fail-closed seam`
    );
  }
});

function factoryDeclaration(
  source: ts.SourceFile,
  name: string
): ts.FunctionDeclaration | undefined {
  let found: ts.FunctionDeclaration | undefined;
  forEachNode(source, (node) => {
    if (
      found === undefined &&
      ts.isFunctionDeclaration(node) &&
      node.name?.text === name
    ) {
      found = node;
    }
  });
  return found;
}

function isCallOf(node: ts.Node, callee: string): node is ts.CallExpression {
  return (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === callee
  );
}

function callArgumentsOf(
  root: ts.Node,
  callee: string
): ts.NodeArray<ts.Expression>[] {
  const calls: ts.NodeArray<ts.Expression>[] = [];
  forEachNode(root, (node) => {
    if (isCallOf(node, callee)) {
      calls.push(node.arguments);
    }
  });
  return calls;
}

function nonCallUsesOf(root: ts.Node, name: string): number {
  let uses = 0;
  const walk = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      return;
    }
    if (isCallOf(node, name)) {
      for (const argument of node.arguments) {
        walk(argument);
      }
      return;
    }
    if (ts.isIdentifier(node) && node.text === name) {
      uses += 1;
      return;
    }
    ts.forEachChild(node, walk);
  };
  walk(root);
  return uses;
}

function namedImports(
  source: ts.SourceFile
): { module: string; name: string }[] {
  const bindings: { module: string; name: string }[] = [];
  forEachNode(source, (node) => {
    if (
      !(
        ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)
      )
    ) {
      return;
    }
    const named = node.importClause?.namedBindings;
    if (named && ts.isNamedImports(named)) {
      for (const element of named.elements) {
        bindings.push({
          module: node.moduleSpecifier.text,
          name: element.name.text,
        });
      }
    }
  });
  return bindings;
}

function localBindingNames(root: ts.Node): Set<string> {
  const names = new Set<string>();
  forEachNode(root, (node) => {
    const bound = localBindingName(node);
    if (bound !== undefined) {
      names.add(bound);
    }
  });
  return names;
}

function localBindingName(node: ts.Node): string | undefined {
  if (
    !(
      ts.isVariableDeclaration(node) ||
      ts.isParameter(node) ||
      ts.isBindingElement(node) ||
      ts.isFunctionDeclaration(node) ||
      ts.isClassDeclaration(node)
    )
  ) {
    return undefined;
  }
  if (node.name === undefined || !ts.isIdentifier(node.name)) {
    return undefined;
  }
  return node.name.text;
}
