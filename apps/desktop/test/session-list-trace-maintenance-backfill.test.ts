import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { DesktopPrismaReader } from "../src/main/database/prisma-client.js";
import {
  backfillSessionListTraceProjections,
  repairSessionListTraceProjectionPage,
} from "../src/main/database/session-list-trace-maintenance.js";
import type { SessionListTraceProjection } from "../src/main/database/session-list-trace-projection.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { insertSqliteSession } from "./sqlite-session-fixtures.js";

type TestDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const TEST_PROJECTION: SessionListTraceProjection = {
  agentCount: 1,
  errorCount: 0,
  fields: {},
  lastActivityAt: "2026-09-21T11:20:00.000Z",
  toolUseCount: 0,
};

describe("repairSessionListTraceProjectionPage", () => {
  it("uses a page size of 8 when none is given", async () => {
    await withDatabase("default-page", async (db) => {
      const ids = Array.from({ length: 9 }, (_, i) => `default-page-${i}`);
      for (const id of ids) {
        await insertSqliteSession(db, id);
      }
      const page = await repairSessionListTraceProjectionPage(db.prisma, null, {
        buildProjection: () => Promise.resolve(TEST_PROJECTION),
      });
      expect(page).toEqual({
        scanned: 8,
        repaired: 8,
        failed: 0,
        nextCursor: "default-page-7",
        done: false,
      });
    });
  });

  it("floors a fractional page size and clamps a zero page size to 1", async () => {
    await withDatabase("clamp-page", async (db) => {
      for (const id of ["clamp-a", "clamp-b", "clamp-c"]) {
        await insertSqliteSession(db, id);
      }
      const build = () => Promise.resolve(TEST_PROJECTION);
      const fractional = await repairSessionListTraceProjectionPage(
        db.prisma,
        null,
        { buildProjection: build, pageSize: 2.9 }
      );
      expect(fractional.scanned).toBe(2);
      expect(fractional.done).toBe(false);
      const zero = await repairSessionListTraceProjectionPage(
        db.prisma,
        fractional.nextCursor,
        { buildProjection: build, pageSize: 0 }
      );
      expect(zero).toEqual({
        scanned: 1,
        repaired: 1,
        failed: 0,
        nextCursor: "clamp-c",
        done: false,
      });
    });
  });

  it("does not count a session whose builder returns null as repaired", async () => {
    await withDatabase("null-build", async (db) => {
      await insertSqliteSession(db, "null-build-a");
      const page = await repairSessionListTraceProjectionPage(db.prisma, null, {
        buildProjection: () => Promise.resolve(null),
        pageSize: 4,
      });
      expect(page).toEqual({
        scanned: 1,
        repaired: 0,
        failed: 0,
        nextCursor: "null-build-a",
        done: true,
      });
    });
  });

  it("logs Error messages and stringified non-Error rejections per session", async () => {
    await withDatabase("log-fail", async (db) => {
      await insertSqliteSession(db, "log-fail-a");
      await insertSqliteSession(db, "log-fail-b");
      const log = vi.fn();
      const buildProjection = (
        _reader: DesktopPrismaReader,
        sessionId: string
      ): Promise<SessionListTraceProjection> =>
        sessionId === "log-fail-a"
          ? Promise.reject(new Error("boom"))
          : Promise.reject("plain-string");
      const page = await repairSessionListTraceProjectionPage(db.prisma, null, {
        buildProjection,
        log,
        pageSize: 4,
      });
      expect(page.failed).toBe(2);
      expect(page.repaired).toBe(0);
      expect(log.mock.calls).toEqual([
        ["session-list trace repair failed for log-fail-a: boom"],
        ["session-list trace repair failed for log-fail-b: plain-string"],
      ]);
    });
  });

  it("keeps the incoming cursor when the page after it is empty", async () => {
    await withDatabase("empty-after", async (db) => {
      await insertSqliteSession(db, "empty-after-a");
      const page = await repairSessionListTraceProjectionPage(
        db.prisma,
        "zzz",
        { buildProjection: () => Promise.resolve(TEST_PROJECTION) }
      );
      expect(page).toEqual({
        scanned: 0,
        repaired: 0,
        failed: 0,
        nextCursor: "zzz",
        done: true,
      });
    });
  });
});

describe("backfillSessionListTraceProjections", () => {
  it("drains every page with the real builder, delays between pages, and logs the total", async () => {
    await withDatabase("backfill-drain", async (db) => {
      await insertSqliteSession(db, "drain-a");
      await insertSqliteSession(db, "drain-b");
      const log = vi.fn();
      const cooperativeDelay = vi.fn(() => Promise.resolve());
      const total = await backfillSessionListTraceProjections(db.prisma, {
        cooperativeDelay,
        log,
        pageSize: 1,
      });
      expect(total).toEqual({ scanned: 2, repaired: 2, failed: 0 });
      expect(cooperativeDelay).toHaveBeenCalledTimes(2);
      expect(log.mock.calls).toEqual([
        ["session-list trace repair complete: 2 repaired, 0 failed, 2 scanned"],
      ]);
      expect(await projectionRowCount(db)).toBe(2);
    });
  });

  it("does not log when nothing was repaired or failed, and runs with no options", async () => {
    await withDatabase("backfill-quiet", async (db) => {
      await insertSqliteSession(db, "quiet-a");
      const first = await backfillSessionListTraceProjections(db.prisma);
      expect(first).toEqual({ scanned: 1, repaired: 1, failed: 0 });
      const log = vi.fn();
      const second = await backfillSessionListTraceProjections(db.prisma, {
        log,
      });
      expect(second).toEqual({ scanned: 1, repaired: 0, failed: 0 });
      expect(log).not.toHaveBeenCalled();
    });
  });
});

async function withDatabase(
  slug: string,
  run: (db: TestDb) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), `iss-14203-${slug}-`));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "store"),
    detectBillingMode: () => "api",
  });
  try {
    await run(db);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}

async function projectionRowCount(db: TestDb): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<
    Array<{ count: number | bigint }>
  >("SELECT COUNT(*) AS count FROM session_list_trace_projection");
  return Number(rows[0]?.count ?? 0);
}
