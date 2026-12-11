import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { test } from "vitest";
import { openTestDb } from "./agent-db-test-utils.js";
import {
  BOOT_NOW,
  makeStoreDir,
  readSession,
  sessionRow,
} from "./sqlite-cov-iss11283-harness.js";

const NOW = "2026-06-07T12:00:00.000Z";
const IDLE_PAST_THRESHOLD = "2026-06-07T08:00:00.000Z";
const RECENT = "2026-06-07T11:30:00.000Z";

test("an idle session that goes stale after boot is swept to inactive while the store stays open (ISS-13294)", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "stale-runtime-sweep-"));
  let resolveEmit: (sessionId: string) => void = () => undefined;
  const firstEmit = new Promise<string>((resolve) => {
    resolveEmit = resolve;
  });
  const db = await openTestDb(dir, {
    now: () => NOW,
    staleSessionSweepIntervalMs: 20,
    emit: (sessionId) => resolveEmit(sessionId),
  });
  try {
    const insert =
      "INSERT INTO sessions (id, status, updated_at, last_activity_at, data_revision) VALUES ($1, $2, $3, $3, 1)";
    await db.run(
      insert,
      "watcher-idle",
      SESSION_STATUS.ACTIVE,
      IDLE_PAST_THRESHOLD
    );
    await db.run(insert, "watcher-recent", SESSION_STATUS.ACTIVE, RECENT);

    assert.equal(await firstEmit, "watcher-idle");

    const rows = await db.prisma.client.session.findMany({
      where: { id: { in: ["watcher-idle", "watcher-recent"] } },
      select: { id: true, status: true, endedAt: true },
      orderBy: { id: "asc" },
    });
    assert.deepEqual(rows, [
      {
        id: "watcher-idle",
        status: SESSION_STATUS.INACTIVE,
        endedAt: IDLE_PAST_THRESHOLD,
      },
      { id: "watcher-recent", status: SESSION_STATUS.ACTIVE, endedAt: null },
    ]);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}, 30_000);

test("the boot sweep honors the same staleMinutes threshold as the runtime sweep (ISS-13294)", async () => {
  const store = await makeStoreDir("stale-minutes-parity");
  const idleFourHours = new Date(
    Date.parse(BOOT_NOW) - 4 * 60 * 60_000
  ).toISOString();
  try {
    await store.seed([
      sessionRow({
        id: "idle-under-custom-threshold",
        status: SESSION_STATUS.ACTIVE,
        updatedAt: idleFourHours,
        lastActivityAt: idleFourHours,
      }),
    ]);

    const { database } = await store.boot({ staleMinutes: 300 });

    assert.equal(
      (await readSession(database, "idle-under-custom-threshold"))?.status,
      SESSION_STATUS.ACTIVE
    );
  } finally {
    await store.dispose();
  }
}, 30_000);
