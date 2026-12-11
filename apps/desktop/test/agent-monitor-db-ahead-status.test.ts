import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, test } from "vitest";
import { openMigrationDatabase } from "../src/main/database/migration/migration-executor.js";
import {
  type EmbeddedMigration,
  type MigrationDb,
  runDesktopMigrations,
} from "../src/main/database/migration/migration-runner.js";
import {
  type RuntimeInfoIpcDeps,
  registerRuntimeInfoIpcHandlers,
} from "../src/main/ipc/runtime-info-ipc.js";
import {
  buildAgentMonitorFailureStatus,
  DesktopMigrationError,
  isDbAheadOfAppError,
  MigrationRefusalKind,
  userFacingMigrationRefusal,
} from "../src/main/lifecycle/migration-refusal.js";
import {
  type AgentMonitorRuntimeStatus,
  AgentMonitorRuntimeStatusKind,
} from "../src/shared/agent-monitor-status.js";
import { unknownCloudReadReadiness } from "../src/shared/cloud-read-readiness-contract.js";
import { RuntimeInfoIpcChannel } from "../src/shared/runtime-info-ipc-channel.js";
import {
  emptyTranscriptStatusCounts,
  TranscriptEgressGate,
} from "../src/shared/transcript-sync-status-contract.js";

type IpcHandler = (event: unknown, payload?: unknown) => unknown;

const TRUSTED_EVENT = { sender: {} };

function migration(name: string, sql: string): EmbeddedMigration {
  return {
    name,
    checksum: createHash("sha256").update(sql, "utf8").digest("hex"),
    sql,
  };
}

const M1 = migration(
  "0001_init",
  "CREATE TABLE widgets (id TEXT PRIMARY KEY, name TEXT);"
);

const tempDirs: string[] = [];

async function freshDb(): Promise<MigrationDb> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "db-ahead-status-"));
  tempDirs.push(dir);
  const { db } = await openMigrationDatabase(path.join(dir, "widgets.sqlite"));
  return db;
}

async function seedTracking(
  db: MigrationDb,
  rows: { name: string; checksum: string }[]
): Promise<void> {
  await db.exec(
    `CREATE TABLE IF NOT EXISTS "_desktop_migrations" (
       "name" TEXT PRIMARY KEY, "checksum" TEXT NOT NULL, "applied_at" TEXT NOT NULL
     );`
  );
  for (const row of rows) {
    await db.query(
      'INSERT INTO "_desktop_migrations" ("name", "checksum", "applied_at") VALUES ($1, $2, $3)',
      [row.name, row.checksum, "2026-01-01T00:00:00.000Z"]
    );
  }
}

function buildRuntimeStatusPayload(
  agentMonitor: AgentMonitorRuntimeStatus,
  dashboardReady: boolean
): unknown {
  const handlers = new Map<string, IpcHandler>();
  const deps: Partial<RuntimeInfoIpcDeps> = {
    isTrustedSender: () => true,
    getAppVersion: () => "0.0.0-test",
    getIsPackaged: () => true,
    getNodeUuid: () => "2f1c8f8e-3b7a-4c1d-9e2f-5a6b7c8d9e0f",
    settingsStore: {
      getAllFlags: () => ({}),
      getApiOrigin: () => "",
      getSandboxBaseDirectory: () => "",
    } as RuntimeInfoIpcDeps["settingsStore"],
    getTranscriptSyncStatus: () =>
      Promise.resolve({
        enabled: false,
        online: false,
        tierGate: TranscriptEgressGate.Denied,
        storeReady: false,
        computeTargetId: null,
        statusCounts: emptyTranscriptStatusCounts(),
      }),
    getActivePort: () => 0,
    getCloudStatus: () => ({ state: "idle" }),
    getCloudConnectionEnabled: () => false,
    getConnectionSecurityStatus: () => ({ mode: "standard", detail: "" }),
    isServerAlive: () => false,
    getGatewayHealthy: () => true,
    getIngestProgress: () => null,
    getFileAccessBlocks: () => [],
    getMaintenanceProgress: () => null,
    getCloudSyncProgress: () => ({
      identified: false,
      pendingBackfillSessions: 0,
      pendingIncrementalSessions: 0,
      readyBackfillSessions: 0,
      readyIncrementalSessions: 0,
      deliveredSessions: 0,
      inFlightTotalSessions: 0,
      sendingSessions: 0,
      backfilling: false,
      caughtUp: false,
      deadLetteredSessions: 0,
      deadLetteredComponents: 0,
    }),
    getDashboardReady: () => dashboardReady,
    getAgentMonitorStatus: () => agentMonitor,
    getCloudReadReadiness: () => unknownCloudReadReadiness(),
  };

  registerRuntimeInfoIpcHandlers(
    { handle: (channel, listener) => handlers.set(channel, listener) },
    deps as RuntimeInfoIpcDeps
  );
  const handler = handlers.get(RuntimeInfoIpcChannel.GetRuntimeStatus);
  if (!handler) {
    throw new Error("GetRuntimeStatus handler must be registered");
  }
  return handler(TRUSTED_EVENT);
}

afterAll(async () => {
  await Promise.all(
    tempDirs.map((dir) => rm(dir, { recursive: true, force: true }))
  );
});

test("a DB-ahead migration history is classified as the DB-ahead condition", async () => {
  const db = await freshDb();
  await seedTracking(db, [
    { name: M1.name, checksum: M1.checksum },
    { name: "0099_from_the_future", checksum: "a".repeat(64) },
  ]);

  let caught: unknown;
  try {
    await runDesktopMigrations(db, {
      migrations: [M1],
      baselineStatements: [],
      baselineMigrations: [],
      legacySentinelTable: "widgets",
    });
  } catch (error) {
    caught = error;
  }

  assert.ok(
    caught instanceof DesktopMigrationError,
    "the runner must throw a DesktopMigrationError on a DB-ahead history"
  );
  assert.equal(
    isDbAheadOfAppError(caught),
    true,
    "the DB-ahead refusal must classify as the DB-ahead condition"
  );
});

test("the runtime status for the DB-ahead failure is FAILED + dbAhead, not healthy", async () => {
  const db = await freshDb();
  await seedTracking(db, [
    { name: M1.name, checksum: M1.checksum },
    { name: "0099_from_the_future", checksum: "a".repeat(64) },
  ]);

  let caught: unknown;
  try {
    await runDesktopMigrations(db, {
      migrations: [M1],
      baselineStatements: [],
      baselineMigrations: [],
      legacySentinelTable: "widgets",
    });
  } catch (error) {
    caught = error;
  }

  const status = buildAgentMonitorFailureStatus(caught);
  assert.equal(status.kind, AgentMonitorRuntimeStatusKind.Failed);
  assert.equal(status.dbAhead, true);
  assert.notEqual(
    status.kind,
    AgentMonitorRuntimeStatusKind.Ready,
    "a DB-ahead failure must never report a ready/healthy runtime"
  );
  assert.ok(
    typeof status.reason === "string" && status.reason.length > 0,
    "the failed status must carry a user-facing reason"
  );

  const payload = buildRuntimeStatusPayload(status, false);
  assert.ok(
    payload && typeof payload === "object",
    "runtime status payload must be an object"
  );
  const shape = payload as Record<string, unknown>;
  assert.deepEqual(shape.agentMonitor, status);
  assert.equal(
    shape.dashboardReady,
    false,
    "the payload must not report the dashboard ready while the DB is ahead"
  );
});

test("a non-DB-ahead boot error is NOT classified as DB-ahead", () => {
  const error = new Error("some unrelated boot failure");
  assert.equal(isDbAheadOfAppError(error), false);
  const status = buildAgentMonitorFailureStatus(error);
  assert.equal(status.kind, AgentMonitorRuntimeStatusKind.Failed);
  assert.equal(
    status.dbAhead,
    false,
    "a generic failure must not surface the update-required state"
  );
});

test("ISS-13909: a checksum-drift refusal marks the status as an inconsistent migration history", async () => {
  const db = await freshDb();
  await seedTracking(db, [{ name: M1.name, checksum: "b".repeat(64) }]);

  let caught: unknown;
  try {
    await runDesktopMigrations(db, {
      migrations: [M1],
      baselineStatements: [],
      baselineMigrations: [],
      legacySentinelTable: "widgets",
    });
  } catch (error) {
    caught = error;
  }

  assert.ok(caught instanceof DesktopMigrationError);
  assert.equal(caught.kind, MigrationRefusalKind.ChecksumDrift);
  const status = buildAgentMonitorFailureStatus(caught);
  assert.equal(status.inconsistentMigrationHistory, true);
  assert.equal(status.dbAhead, false);
  assert.equal(
    status.reason,
    userFacingMigrationRefusal(MigrationRefusalKind.ChecksumDrift)
  );
});

test("ISS-13909: only checksum drift and a history gap mark an inconsistent migration history", () => {
  const marked = Object.values(MigrationRefusalKind).filter(
    (kind) =>
      buildAgentMonitorFailureStatus(new DesktopMigrationError(kind, "detail"))
        .inconsistentMigrationHistory === true
  );
  assert.deepEqual(marked.sort(), [
    MigrationRefusalKind.ChecksumDrift,
    MigrationRefusalKind.HistoryGap,
  ]);
  assert.equal(
    "inconsistentMigrationHistory" in
      buildAgentMonitorFailureStatus(new Error("unrelated boot failure")),
    false
  );
});
