import assert from "node:assert/strict";
import { afterEach, test } from "vitest";
import { clearOutboxOnAck } from "../src/main/agent-sync/agent-session-outbox-writers.js";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import {
  DbHostShutdownError,
  DbHostShutdownReason,
} from "../src/shared/db-host-shutdown-error.js";
import {
  flushAgentSessionSync,
  makeService,
  ResettingSyncSource,
} from "./agent-session-sync-service-fixtures.js";
import { makeSyncedSession } from "./fake-sync-source.js";

const SYNC_TAG = "agent-session-sync";

afterEach(() => {
  gatewayLog.clear();
  gatewayLog.setVerbose(false);
});

async function runSyncTickFailingWith(error: Error): Promise<string[]> {
  const source = new ResettingSyncSource([
    makeSyncedSession("s1", "2026-06-08T12:00:00.000Z"),
  ]);
  source.onLoad = () => {
    throw error;
  };
  const service = makeService(source, () =>
    Promise.resolve({ accepted: true })
  );

  gatewayLog.clear();
  service.start();
  await flushAgentSessionSync();
  service.stop();

  return gatewayLog
    .getEntries()
    .filter((entry) => entry.tag === SYNC_TAG)
    .map((entry) => `${entry.level}: ${entry.message}`);
}

test("a graceful db-host exit is not logged as a sync failure", async () => {
  const lines = await runSyncTickFailingWith(
    new DbHostShutdownError(
      DbHostShutdownReason.Exited,
      "db-host exited (code: 0)"
    )
  );

  assert.deepEqual(
    lines.filter((line) => line.includes("sync failed")),
    [],
    `a quit must not read as a sync failure; saw ${JSON.stringify(lines)}`
  );
});

test("a real sync failure is still warned, with its message", async () => {
  const lines = await runSyncTickFailingWith(
    new Error("SQLITE_BUSY: database is locked")
  );

  assert.ok(
    lines.some(
      (line) =>
        line.startsWith("warn:") &&
        line.includes("sync failed: SQLITE_BUSY: database is locked")
    ),
    `a genuine failure must stay loud; saw ${JSON.stringify(lines)}`
  );
});

test("the abandonment is still traceable when verbose logging is on", async () => {
  gatewayLog.setVerbose(true);
  const lines = await runSyncTickFailingWith(
    new DbHostShutdownError(
      DbHostShutdownReason.Exited,
      "db-host exited (code: 0)"
    )
  );

  assert.ok(
    lines.some((line) =>
      line.includes("sync abandoned: db-host shutting down")
    ),
    `quiet is not silent — the reason is still recorded; saw ${JSON.stringify(lines)}`
  );
});

test("an outbox-clear failure still warns, even during a shutdown", async () => {
  gatewayLog.clear();
  const source = {
    clearOutboxEntries: () =>
      Promise.reject(
        new DbHostShutdownError(
          DbHostShutdownReason.Exited,
          "db-host exited (code: 0)"
        )
      ),
  } as unknown as AgentSessionSyncSource;

  const cleared = await clearOutboxOnAck({ sourceKey: "target-1", source }, [
    "a",
    "b",
  ]);

  assert.equal(
    cleared.cleared,
    false,
    "a failed durable clear must report failure so ack processing aborts"
  );
  const warnings = gatewayLog
    .getEntries()
    .filter((entry) => entry.level === "warn")
    .map((entry) => entry.message);
  assert.ok(
    warnings.some((message) =>
      message.startsWith("failed to clear 2 acked outbox row(s)")
    ),
    "acked-but-uncleared rows are durable-data risk — this must never go quiet; " +
      `saw ${JSON.stringify(warnings)}`
  );
});
