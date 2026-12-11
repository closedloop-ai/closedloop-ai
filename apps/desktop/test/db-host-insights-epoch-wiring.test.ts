import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Node, SourceFile } from "typescript6";
import {
  createSourceFile,
  forEachChild,
  isCallExpression,
  isFunctionDeclaration,
  isPropertyAccessExpression,
  isPropertyAssignment,
  ScriptKind,
  ScriptTarget,
} from "typescript6";
import { test } from "vitest";

const DB_HOST_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/main/database/db-host"
);
const WORKER_PATH = path.join(DB_HOST_DIR, "db-host-worker.ts");
const STORE_HOST_PATH = path.join(DB_HOST_DIR, "db-store-host.ts");
const COMMITTED_WRITE_PROPERTY = "onCommittedWrite";

function parse(file: string): SourceFile {
  return createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ScriptTarget.Latest,
    true,
    ScriptKind.TS
  );
}

function methodCallsUnder(root: Node, source: SourceFile): string[] {
  const calls: string[] = [];
  const visit = (node: Node): void => {
    if (isCallExpression(node) && isPropertyAccessExpression(node.expression)) {
      calls.push(node.expression.getText(source));
    }
    forEachChild(node, visit);
  };
  visit(root);
  return calls;
}

function propertyInitializers(source: SourceFile, name: string): string[] {
  const initializers: string[] = [];
  forEachChild(source, function visit(node: Node): void {
    if (isPropertyAssignment(node) && node.name.getText(source) === name) {
      initializers.push(node.initializer.getText(source));
    }
    forEachChild(node, visit);
  });
  return initializers;
}

function callsUnderProperty(source: SourceFile, name: string): string[] {
  const calls: string[] = [];
  forEachChild(source, function visit(node: Node): void {
    if (isPropertyAssignment(node) && node.name.getText(source) === name) {
      calls.push(...methodCallsUnder(node.initializer, source));
    }
    forEachChild(node, visit);
  });
  return calls;
}

function findFunction(source: SourceFile, name: string): Node {
  let found: Node | undefined;
  forEachChild(source, (node) => {
    if (isFunctionDeclaration(node) && node.name?.getText(source) === name) {
      found = node;
    }
  });
  if (!found) {
    throw new Error(`${name} not found in ${source.fileName}`);
  }
  return found;
}

test("ISS-7110: the store thread posts a committed write to the dispatcher", () => {
  const source = parse(STORE_HOST_PATH);
  const initializers = propertyInitializers(source, COMMITTED_WRITE_PROPERTY);
  assert.notEqual(
    initializers.length,
    0,
    `openSqliteAgentDatabase must still be passed ${COMMITTED_WRITE_PROPERTY} on ` +
      "the store thread — without it, backfill and importer writes advance no epoch " +
      "at all and the ISS-7110 onboarding zeros come straight back"
  );
  assert.ok(
    callsUnderProperty(source, COMMITTED_WRITE_PROPERTY).includes("deps.post"),
    `${COMMITTED_WRITE_PROPERTY} must relay to the dispatcher — ` +
      "`process.parentPort` is undefined in a worker, so a bump that is not " +
      "posted reaches the insights cache by no other route (ISS-8246 M1)"
  );
});

test("ISS-7110: the dispatcher applies that bump to the insights cache", () => {
  const source = parse(WORKER_PATH);
  assert.ok(
    propertyInitializers(source, COMMITTED_WRITE_PROPERTY).includes(
      "handleCommittedWrite"
    ),
    `the dispatcher must hand its store client ${COMMITTED_WRITE_PROPERTY} — ` +
      "an unhandled relay message is silently dropped"
  );
  assert.ok(
    methodCallsUnder(
      findFunction(source, "handleCommittedWrite"),
      source
    ).includes("insightsCache.bumpDataEpoch"),
    "handleCommittedWrite must bump the FEA-2055 insights epoch — without it, " +
      "backfill/importer writes never invalidate the cache (ISS-7110)"
  );
});
