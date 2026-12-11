import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Node, SourceFile } from "typescript6";
import {
  createSourceFile,
  forEachChild,
  isArrowFunction,
  isCallExpression,
  isClassDeclaration,
  isExpressionStatement,
  isFunctionDeclaration,
  isFunctionExpression,
  isIdentifier,
  isMethodDeclaration,
  ScriptKind,
  ScriptTarget,
} from "typescript6";
import { afterAll, afterEach, beforeAll, describe, test } from "vitest";
import { DbHostClient } from "../src/main/database/db-host/db-host-client.js";
import { createDbHostDurableLogRelay } from "../src/main/database/db-host/db-host-durable-log.js";
import {
  type DbHostDurableLogResponse,
  DbHostResponseKind,
} from "../src/main/database/db-host/db-host-protocol.js";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { planSyncedSessionHydration } from "../src/main/database/synced-session-hydration-plan.js";
import {
  routeDurableLogsToSink,
  writeGatewayLogEntry,
  writePersistentLog,
} from "../src/main/logging/durable-log-sink.js";
import {
  electronLog,
  initializePersistentLogging,
} from "../src/main/logging/persistent-log.js";
import type {
  DbHostChildListenerArgs,
  DbHostChildMessageListener,
} from "./db-host-fake-child-support.js";

const RELAYED_LINE_RE =
  /\[warn]\s+\[sync-source] sync-source: hydration sizing read failed for 3 session\(s\); falling back to fixed 200-id chunks: reader unavailable/;
const EXPECTED_RELAYED_LINE =
  "[sync-source] sync-source: hydration sizing read failed for 3 session(s); falling back to fixed 200-id chunks: reader unavailable";
const RELAYED_GATEWAY_ENTRY_RE = /relayed gateway entry/;
const DEGRADED_COLUMN_RE = /degraded a column/;
const FORGED_LINE_COLLAPSED_RE = /first forged second line/;
const UNUSABLE_LEVEL_RE =
  /\[warn]\s+\[persistent-log] relayed line carried an unusable level \("catastrophe"\); recorded at warn/;
const SHARED_RELAY_FACTORY_RE = /createDbHostDurableLogRelay\(/;
const KNOWN_ERROR_LEVEL_RE =
  /\[error]\s+\[sync-source] real error from the child/;
const UNUSABLE_LEVEL_NOTICE_RE = /unusable level/;
const QUOTED_LEVEL_RE = /unusable level \("([^"]*)"\)/;

const IDS = ["s0", "s1", "s2"];
const SIZING_READ_ERROR = "reader unavailable";

const WORKER_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../src/main/database/db-host/db-host-worker.ts"
);

const logDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "db-host-durable-log-relay-")
);
const logPath = path.join(logDir, "main.log");
const originalLogPathResolver = electronLog.transports.file.resolvePathFn;

beforeAll(() => {
  electronLog.transports.file.resolvePathFn = () => logPath;
  initializePersistentLogging();
});

afterEach(() => {
  routeDurableLogsToSink(null);
});

afterAll(() => {
  electronLog.transports.file.resolvePathFn = originalLogPathResolver;
  fs.rmSync(logDir, { force: true, recursive: true });
});

describe("ISS-7882: the db-host child's durable lines reach main.log", () => {
  test("with no relay installed the same production write lands locally", async () => {
    const offsetBefore = logByteLength();

    await planSyncedSessionHydration(
      failingPrisma(),
      IDS,
      { omitEventData: true },
      () => undefined
    );

    assert.match(
      logSince(offsetBefore),
      RELAYED_LINE_RE,
      "a process that owns a transport writes the degrade straight to it"
    );
  });

  test("a relayed warning reaches main.log only after crossing to main", async () => {
    const posted: DbHostDurableLogResponse[] = [];
    routeDurableLogsToSink(
      createDbHostDurableLogRelay({ post: (m) => posted.push(m) })
    );
    const offsetBefore = logByteLength();

    await planSyncedSessionHydration(
      failingPrisma(),
      IDS,
      { omitEventData: true },
      () => undefined
    );

    assert.equal(
      logSince(offsetBefore),
      "",
      "a process with a relay must not also write the line locally"
    );
    assert.deepEqual(posted, [
      {
        kind: DbHostResponseKind.DurableLog,
        level: "warn",
        line: EXPECTED_RELAYED_LINE,
      },
    ]);

    routeDurableLogsToSink(null);
    deliverToMain(posted[0]);

    assert.match(
      logSince(offsetBefore),
      RELAYED_LINE_RE,
      "main appends the child's line to its own main.log, at the child's level"
    );
  });

  test("a relayed line with an unusable level is written at warn, never dropped", () => {
    const offsetBefore = logByteLength();

    deliverToMain({
      kind: DbHostResponseKind.DurableLog,
      level: "catastrophe" as unknown as DbHostDurableLogResponse["level"],
      line: "[sync-source] degraded a column",
    });

    const written = logSince(offsetBefore);
    assert.match(
      written,
      UNUSABLE_LEVEL_RE,
      "the line must survive, at warn, saying its level was unusable"
    );
    assert.match(written, DEGRADED_COLUMN_RE);
  });

  test("a relayed line cannot forge a second log entry with a newline", () => {
    const offsetBefore = logByteLength();

    deliverToMain({
      kind: DbHostResponseKind.DurableLog,
      level: "warn",
      line: "[sync-source] first\nforged second line",
    });

    const written = logSince(offsetBefore);
    assert.equal(
      written.trimEnd().split("\n").length,
      1,
      `one relayed message must occupy exactly one line; got ${JSON.stringify(written)}`
    );
    assert.match(
      written,
      FORGED_LINE_COLLAPSED_RE,
      "and the text is kept — the separator is neutralised, not the content"
    );
  });

  test("the seam sits at the funnel, so every durable writer in the child routes", () => {
    const posted: DbHostDurableLogResponse[] = [];
    routeDurableLogsToSink(
      createDbHostDurableLogRelay({ post: (m) => posted.push(m) })
    );
    const offsetBefore = logByteLength();

    writeGatewayLogEntry({
      timestamp: "2026-08-24T00:00:00.000Z",
      level: "error",
      tag: "agent-sqlite",
      message: "relayed gateway entry",
    });

    assert.equal(logSince(offsetBefore), "");
    assert.equal(posted.length, 1);
    assert.equal(posted[0].level, "error");
    assert.match(posted[0].line, RELAYED_GATEWAY_ENTRY_RE);
  });

  test("the relay swallows a throwing post without affecting the caller", () => {
    const relay = createDbHostDurableLogRelay({
      post: () => {
        throw new Error("port gone");
      },
    });
    routeDurableLogsToSink(relay);
    const offsetBefore = logByteLength();

    assert.doesNotThrow(() =>
      writePersistentLog("warn", "scope", "line after port gone")
    );

    routeDurableLogsToSink(null);
    assert.equal(
      logSince(offsetBefore),
      "",
      "the relay consumed the line — it must not have leaked to the local transport"
    );
  });

  test("a relayed line with a known level keeps that level, not warn", () => {
    const offsetBefore = logByteLength();

    deliverToMain({
      kind: DbHostResponseKind.DurableLog,
      level: "error",
      line: "[sync-source] real error from the child",
    });

    const written = logSince(offsetBefore);
    assert.match(
      written,
      KNOWN_ERROR_LEVEL_RE,
      "a known level must pass through verbatim, not degrade to warn"
    );
    assert.doesNotMatch(
      written,
      UNUSABLE_LEVEL_NOTICE_RE,
      "a known level must not trigger the unusable-level prefix"
    );
  });

  test("an unusable level longer than 32 characters is truncated in the notice", () => {
    const longLevel = "x".repeat(4096);
    const offsetBefore = logByteLength();

    deliverToMain({
      kind: DbHostResponseKind.DurableLog,
      level: longLevel as unknown as DbHostDurableLogResponse["level"],
      line: "[sync-source] long level probe",
    });

    const written = logSince(offsetBefore);
    assert.match(
      written,
      UNUSABLE_LEVEL_NOTICE_RE,
      "a non-level string must trigger the unusable-level notice"
    );
    const quotedLevelMatch = written.match(QUOTED_LEVEL_RE);
    assert.ok(quotedLevelMatch, "the notice must quote the level");
    assert.equal(
      quotedLevelMatch[1].length,
      32,
      `the quoted level must be truncated to 32 characters, got ${quotedLevelMatch[1].length}`
    );
  });
});

describe("ISS-7882: the worker installs the relay", () => {
  test("installs it at module scope, built by the shared factory", () => {
    const install = readModuleScopeCalls(readWorkerSource()).find(
      ([callee]) => callee === "routeDurableLogsToSink"
    );
    assert.ok(
      install,
      "db-host-worker.ts must call routeDurableLogsToSink at MODULE SCOPE — " +
        "without it every durable line this process writes is buffered and never " +
        "drained, which is the whole of ISS-7882"
    );
    assert.match(
      install[1],
      SHARED_RELAY_FACTORY_RE,
      "the sink must be the shared factory, not a second inline post closure — " +
        "an inline one would not carry the factory's never-throw guarantee"
    );
  });

  test("installs it before any module-scope work that can log", () => {
    const calls = readTopLevelCallOrder(readWorkerSource());
    const installAt = calls.indexOf("routeDurableLogsToSink");
    assert.notEqual(installAt, -1);
    for (const later of [
      "installProcessCrashLogging",
      "startDbHostProfiling",
      "createDbHostOpLanes",
    ]) {
      const laterAt = calls.indexOf(later);
      assert.notEqual(laterAt, -1, `${later} is no longer at module scope`);
      assert.ok(
        installAt < laterAt,
        `the durable-log relay must be installed before ${later} runs`
      );
    }
  });
});

function failingPrisma(): DesktopPrisma {
  return {
    read: () => Promise.reject(new Error(SIZING_READ_ERROR)),
  } as unknown as DesktopPrisma;
}

function deliverToMain(message: DbHostDurableLogResponse): void {
  let messageListener: DbHostChildMessageListener | undefined;
  const child = {
    stderr: null,
    on(...args: DbHostChildListenerArgs): unknown {
      if (args[0] === "message") {
        messageListener = args[1];
      }
      return child;
    },
    postMessage() {},
    kill() {},
  };
  const client = new DbHostClient({
    onEmit: () => undefined,
    onLog: () => undefined,
    fork: () => child,
  });
  client.start({ dataDir: logDir }).catch(() => undefined);
  if (!messageListener) {
    throw new Error("DbHostClient did not register a message listener");
  }
  messageListener(message);
}

function logByteLength(): number {
  return fs.existsSync(logPath) ? fs.statSync(logPath).size : 0;
}

function logSince(offset: number): string {
  return fs.existsSync(logPath)
    ? fs.readFileSync(logPath).subarray(offset).toString("utf8")
    : "";
}

function readWorkerSource(): SourceFile {
  return createSourceFile(
    WORKER_PATH,
    fs.readFileSync(WORKER_PATH, "utf8"),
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
    if (isDeferredBody(node)) {
      return;
    }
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

function isDeferredBody(node: Node): boolean {
  return (
    isFunctionDeclaration(node) ||
    isFunctionExpression(node) ||
    isArrowFunction(node) ||
    isMethodDeclaration(node) ||
    isClassDeclaration(node)
  );
}
