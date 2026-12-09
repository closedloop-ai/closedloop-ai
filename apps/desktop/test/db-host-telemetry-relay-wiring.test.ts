import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Node, SourceFile } from "typescript6";
import {
  createSourceFile,
  forEachChild,
  isCallExpression,
  isExpressionStatement,
  isIdentifier,
  ScriptKind,
  ScriptTarget,
} from "typescript6";
import { describe, test } from "vitest";

const SHARED_SINK_FACTORY_RE = /createDbHostTelemetryRelaySink\(/;

const WORKER_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/main/database/db-host/db-host-worker.ts"
);

function readWorkerSource(): SourceFile {
  return createSourceFile(
    WORKER_PATH,
    readFileSync(WORKER_PATH, "utf8"),
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );
}

function readModuleScopeCalls(source: SourceFile): [string, string][] {
  const calls: [string, string][] = [];
  for (const statement of source.statements) {
    if (!isExpressionStatement(statement)) {
      continue;
    }
    const call: Node = statement.expression;
    if (!(isCallExpression(call) && isIdentifier(call.expression))) {
      continue;
    }
    calls.push([
      call.expression.getText(source),
      call.arguments.map((argument) => argument.getText(source)).join(", "),
    ]);
  }
  return calls;
}

function readTopLevelCallOrder(source: SourceFile): string[] {
  const calls: string[] = [];
  const visit = (node: Node): void => {
    if (isCallExpression(node) && isIdentifier(node.expression)) {
      calls.push(node.expression.getText(source));
    }
    forEachChild(node, visit);
  };
  for (const statement of source.statements) {
    visit(statement);
  }
  return calls;
}

describe("db-host worker telemetry relay wiring", () => {
  test("installs the relay sink at module scope, built by the shared factory", () => {
    const calls = readModuleScopeCalls(readWorkerSource());
    const install = calls.find(
      ([callee]) => callee === "setTelemetryRelaySink"
    );
    assert.ok(
      install,
      "db-host-worker.ts must call setTelemetryRelaySink at MODULE SCOPE — " +
        "without it every event this process raises reaches a null transport " +
        "and is discarded, which is the whole of ISS-7109"
    );
    assert.match(
      install[1],
      SHARED_SINK_FACTORY_RE,
      "the sink must be the shared factory, not a second inline post closure — " +
        "an inline one would not carry the factory's never-throw guarantee, and " +
        "this reporter runs after the hook transaction has already committed"
    );
  });

  test("installs the sink before any module-scope work that can emit", () => {
    const calls = readTopLevelCallOrder(readWorkerSource());
    const installAt = calls.indexOf("setTelemetryRelaySink");
    assert.notEqual(installAt, -1);
    for (const later of ["startDbHostProfiling", "createDbHostOpLanes"]) {
      const laterAt = calls.indexOf(later);
      assert.notEqual(laterAt, -1, `${later} is no longer at module scope`);
      assert.ok(
        installAt < laterAt,
        `the relay must be installed before ${later} runs`
      );
    }
  });
});
