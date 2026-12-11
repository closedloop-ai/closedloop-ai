import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript6";
import { test } from "vitest";
import { claudeCaptureGate } from "../src/main/telemetry/otlp-receiver-wiring.js";
import { forEachNode, parseTypeScriptFile } from "./helpers/ts-ast.js";

const DESKTOP_ROOT = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  ".."
);
const RECEIVERS_SOURCE = "src/main/dashboard/agent-capture-receivers.ts";
const CAPTURE_CORE_SOURCE = "src/main/dashboard/agent-capture-core.ts";
const RECEIVERS_FACTORY = "createAgentCaptureReceivers";
const GATE_HELPER = "claudeCaptureGate";
const REQUIRED_GATE_READERS = {
  isOtelCaptureEnabled: "isClaudeCodeOtelCaptureEnabled",
  isClaudeCollectorEnabled: "currentCollectorEnabledState",
} as const;
const CORE_READER_BINDINGS = ["options", "currentCollectorEnabledState"];

test("ISS-7352: capture requires the OTel toggle AND the Claude collector", () => {
  const cases = [
    { otel: true, collector: true, allowed: true },
    { otel: true, collector: false, allowed: false },
    { otel: false, collector: true, allowed: false },
    { otel: false, collector: false, allowed: false },
  ];

  for (const { otel, collector, allowed } of cases) {
    const gate = claudeCaptureGate({
      isOtelCaptureEnabled: () => otel,
      isClaudeCollectorEnabled: () => collector,
    });
    assert.equal(
      gate(),
      allowed,
      `otel=${otel} collector=${collector} should be ${allowed}`
    );
  }
});

test("ISS-7352: both switches are re-read on every export", () => {
  let otel = true;
  let collector = true;
  const gate = claudeCaptureGate({
    isOtelCaptureEnabled: () => otel,
    isClaudeCollectorEnabled: () => collector,
  });

  assert.equal(gate(), true);
  collector = false;
  assert.equal(gate(), false, "turning the collector off takes effect at once");
  collector = true;
  otel = false;
  assert.equal(gate(), false, "turning OTel capture off takes effect at once");
  otel = true;
  assert.equal(gate(), true, "and turning both back on resumes capture");
});

test("ISS-7352: the composition root's capture gate reads the real switches", () => {
  const root = parseTypeScriptFile(path.join(DESKTOP_ROOT, RECEIVERS_SOURCE));
  const gate = captureGateCall(root);

  assert.equal(
    gate?.callee,
    GATE_HELPER,
    `isClaudeCaptureEnabled must be built by ${GATE_HELPER}(...) in ${RECEIVERS_SOURCE}; reading one switch inline lets OTel rows write while the collector UI says Claude collection is off`
  );
  for (const [reader, required] of Object.entries(REQUIRED_GATE_READERS)) {
    const shape = gate?.readers.get(reader);
    assert.ok(shape, `${GATE_HELPER} must be passed a ${reader} reader`);
    assert.ok(
      shape.names.has(required),
      `${reader} must read ${required}; anything else captures Claude Code telemetry on a setting the user never turned on (ISS-4779 closed-by-default)`
    );
    assert.equal(
      shape.usesTrueLiteral,
      false,
      `${reader} must not fall back to \`true\` — an absent reader means the switch is OFF, not on`
    );
  }
});

test("ISS-13452: the capture core hands the receivers its real switch readers", () => {
  const factoryArgument = callObjectArgument(
    parseTypeScriptFile(path.join(DESKTOP_ROOT, CAPTURE_CORE_SOURCE)),
    RECEIVERS_FACTORY
  );
  assert.ok(
    factoryArgument,
    `${CAPTURE_CORE_SOURCE} must call ${RECEIVERS_FACTORY} with an options object`
  );
  for (const binding of CORE_READER_BINDINGS) {
    assert.equal(
      factoryArgument.properties.some(
        (property) =>
          ts.isShorthandPropertyAssignment(property) &&
          property.name.text === binding
      ),
      true,
      `${RECEIVERS_FACTORY} must be passed the core's own ${binding}; a replacement reads a setting the user never set`
    );
  }
});

function callObjectArgument(
  source: ts.SourceFile,
  callee: string
): ts.ObjectLiteralExpression | null {
  let found: ts.ObjectLiteralExpression | null = null;
  forEachNode(source, (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === callee &&
      node.arguments.length === 1 &&
      ts.isObjectLiteralExpression(node.arguments[0])
    ) {
      found = node.arguments[0];
    }
  });
  return found;
}

type CaptureGateCall = {
  callee: string;
  readers: Map<string, GateReaderShape>;
};

type GateReaderShape = {
  names: Set<string>;
  usesTrueLiteral: boolean;
};

function captureGateCall(source: ts.SourceFile): CaptureGateCall | null {
  let call: CaptureGateCall | null = null;
  forEachNode(source, (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "isClaudeCaptureEnabled" &&
      ts.isCallExpression(node.initializer) &&
      ts.isIdentifier(node.initializer.expression)
    ) {
      call = {
        callee: node.initializer.expression.text,
        readers: gateReadersOf(node.initializer.arguments),
      };
    }
  });
  return call;
}

function gateReadersOf(
  args: ts.NodeArray<ts.Expression>
): Map<string, GateReaderShape> {
  const readers = new Map<string, GateReaderShape>();
  for (const argument of args) {
    if (!ts.isObjectLiteralExpression(argument)) {
      continue;
    }
    for (const property of argument.properties) {
      if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.name)) {
        readers.set(property.name.text, readerShapeOf(property.initializer));
      }
    }
  }
  return readers;
}

function readerShapeOf(initializer: ts.Expression): GateReaderShape {
  const names = new Set<string>();
  let usesTrueLiteral = false;
  forEachNode(initializer, (node) => {
    if (ts.isIdentifier(node)) {
      names.add(node.text);
    }
    if (node.kind === ts.SyntaxKind.TrueKeyword) {
      usesTrueLiteral = true;
    }
  });
  return { names, usesTrueLiteral };
}
