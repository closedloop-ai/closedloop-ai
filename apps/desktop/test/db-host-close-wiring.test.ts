import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Node } from "typescript6";
import {
  createSourceFile,
  forEachChild,
  isCallExpression,
  isFunctionDeclaration,
  isIdentifier,
  ScriptKind,
  ScriptTarget,
} from "typescript6";
import { describe, test } from "vitest";

const WORKER_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/main/database/db-host/db-host-worker.ts"
);

function readCallsInHandleMessage(): string[] {
  const source = createSourceFile(
    WORKER_PATH,
    readFileSync(WORKER_PATH, "utf8"),
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );
  let handleMessage: Node | undefined;
  forEachChild(source, (node) => {
    if (
      isFunctionDeclaration(node) &&
      node.name?.getText(source) === "handleMessage"
    ) {
      handleMessage = node;
    }
  });
  if (!handleMessage) {
    throw new Error("handleMessage not found in db-host-worker.ts");
  }
  const calls: string[] = [];
  const visit = (node: Node): void => {
    if (isCallExpression(node) && isIdentifier(node.expression)) {
      calls.push(node.expression.getText(source));
    }
    forEachChild(node, visit);
  };
  forEachChild(handleMessage, visit);
  return calls;
}

function readEveryCallInHandleMessage(): string[] {
  const source = createSourceFile(
    WORKER_PATH,
    readFileSync(WORKER_PATH, "utf8"),
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );
  let handleMessage: Node | undefined;
  forEachChild(source, (node) => {
    if (
      isFunctionDeclaration(node) &&
      node.name?.getText(source) === "handleMessage"
    ) {
      handleMessage = node;
    }
  });
  if (!handleMessage) {
    throw new Error("handleMessage not found in db-host-worker.ts");
  }
  const calls: string[] = [];
  const visit = (node: Node): void => {
    if (isCallExpression(node)) {
      calls.push(node.expression.getText(source));
    }
    forEachChild(node, visit);
  };
  forEachChild(handleMessage, visit);
  return calls;
}

describe("db-host worker Close wiring", () => {
  test("terminates the store thread before it acknowledges main", () => {
    const calls = readEveryCallInHandleMessage();
    const terminateAt = calls.indexOf("storeClient?.terminate");
    assert.notEqual(
      terminateAt,
      -1,
      "the Close case must terminate the store thread — nothing else releases it, " +
        "and `process.exit` in the worker stops only that thread (ISS-8246 probe 8)"
    );
    const ackAt = calls.lastIndexOf("post");
    assert.ok(
      ackAt > terminateAt,
      "main's Close acknowledgement must follow the store thread's termination"
    );
  });

  test("delegates shutdown to runDbHostCloseSequence, before it exits", () => {
    const calls = readCallsInHandleMessage();
    const sequenceAt = calls.indexOf("runDbHostCloseSequence");
    assert.notEqual(
      sequenceAt,
      -1,
      "the worker must route its Close teardown through runDbHostCloseSequence, " +
        "not inline the store close and profile flush again"
    );
    const exitAt = calls.lastIndexOf("post");
    assert.ok(
      exitAt > sequenceAt,
      "the Close acknowledgement must follow the teardown, not precede it"
    );
  });
});
