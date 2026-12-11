import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, test } from "vitest";
import type { DesktopPrisma } from "../src/main/database/prisma-client.js";
import { planSyncedSessionHydration } from "../src/main/database/synced-session-hydration-plan.js";
import {
  electronLog,
  initializePersistentLogging,
} from "../src/main/logging/persistent-log.js";

const EXPECTED_LEVEL = "warn";
const EXPECTED_SCOPE = "sync-source";
const EXPECTED_MESSAGE =
  "sync-source: hydration sizing read failed for 3 session(s); falling back to fixed 200-id chunks: reader unavailable";
const DURABLE_LINE_RE =
  /\[warn]\s+\[sync-source] sync-source: hydration sizing read failed for 3 session\(s\); falling back to fixed 200-id chunks: reader unavailable/;

const IDS = ["s0", "s1", "s2"];
const SIZING_READ_ERROR = "reader unavailable";

const logDir = fs.mkdtempSync(
  path.join(os.tmpdir(), "synced-session-hydration-durable-log-")
);
const logPath = path.join(logDir, "main.log");
const originalLogPathResolver = electronLog.transports.file.resolvePathFn;

beforeAll(() => {
  electronLog.transports.file.resolvePathFn = () => logPath;
  initializePersistentLogging();
});

afterAll(() => {
  electronLog.transports.file.resolvePathFn = originalLogPathResolver;
  fs.rmSync(logDir, { force: true, recursive: true });
});

describe("ISS-6204: the hydration sizing degrade writes a durable warning", () => {
  test("reports the degrade at warn level, on the hydration scope, with the generated wording", async () => {
    const durable: { level: string; scope: string; message: string }[] = [];

    await planSyncedSessionHydration(
      failingPrisma(),
      IDS,
      { omitEventData: true },
      () => undefined,
      (level, scope, message) => durable.push({ level, scope, message })
    );

    assert.equal(
      durable.length,
      1,
      "the degrade writes exactly one durable warning, not zero and not one per id"
    );
    assert.deepEqual(durable[0], {
      level: EXPECTED_LEVEL,
      scope: EXPECTED_SCOPE,
      message: EXPECTED_MESSAGE,
    });
  });

  test("the four-argument production call invokes the real writePersistentLog default", async () => {
    const offsetBefore = logByteLength();

    await planSyncedSessionHydration(
      failingPrisma(),
      IDS,
      { omitEventData: true },
      () => undefined
    );

    assert.match(logSince(offsetBefore), DURABLE_LINE_RE);
  });

  test("a sizing read that SUCCEEDS writes no durable warning", async () => {
    const durable: { level: string; scope: string; message: string }[] = [];
    const diagnostics: string[] = [];
    const offsetBefore = logByteLength();

    const chunks = await planSyncedSessionHydration(
      healthyPrisma(),
      IDS,
      { omitEventData: true },
      (message) => diagnostics.push(message),
      (level, scope, message) => durable.push({ level, scope, message })
    );

    assert.deepEqual(durable, [], "a successful sizing read is not a degrade");
    assert.deepEqual(diagnostics, []);
    assert.equal(
      logSince(offsetBefore),
      "",
      "and nothing reaches the durable file either"
    );
    assert.deepEqual(chunks, [IDS]);
  });
});

function failingPrisma(): DesktopPrisma {
  return {
    read: () => Promise.reject(new Error(SIZING_READ_ERROR)),
  } as unknown as DesktopPrisma;
}

function healthyPrisma(): DesktopPrisma {
  return {
    read: (
      fn: (client: { $queryRawUnsafe: () => Promise<unknown[]> }) => unknown
    ) =>
      fn({
        $queryRawUnsafe: () =>
          Promise.resolve(
            IDS.map((id) => ({
              session_id: id,
              metadata_bytes: 0,
              event_rows: 0,
              token_event_rows: 0,
              activity_segment_rows: 0,
            }))
          ),
      }),
  } as unknown as DesktopPrisma;
}

function logByteLength(): number {
  return fs.existsSync(logPath) ? fs.statSync(logPath).size : 0;
}

function logSince(offset: number): string {
  return fs.existsSync(logPath)
    ? fs.readFileSync(logPath).subarray(offset).toString("utf8")
    : "";
}
