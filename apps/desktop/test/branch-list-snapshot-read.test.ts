import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createClient } from "@libsql/client";
import { BRANCH_LIST_COMPLETE_COHORT_MAX_ROWS } from "@repo/api/src/types/branch-list-work-budget";
import { describe, test } from "vitest";
import { ZodError } from "zod";
import {
  branchListSnapshotRequestSchema,
  parseBranchListSnapshot,
  readBranchListSnapshot,
} from "../src/main/database/branch-list-snapshot-read.js";
import type {
  DesktopPrisma,
  DesktopPrismaReadClient,
  DesktopPrismaReader,
} from "../src/main/database/prisma-client.js";
import { seeder, withAcDb } from "./branch-reads-ac-test-helpers.js";
import { link } from "./shared-branches-test-helpers.js";

describe("Desktop Branch List snapshot read", () => {
  test("executes all five list inputs inside one read transaction", async () => {
    const transaction = {
      sessionArtifactLink: { findMany: () => Promise.resolve([]) },
      $queryRawUnsafe: () => Promise.resolve([]),
    } as unknown as DesktopPrismaReader;
    let transactionCalls = 0;
    const reader = {
      $transaction: <T>(work: (client: DesktopPrismaReader) => Promise<T>) => {
        transactionCalls += 1;
        return work(transaction);
      },
    } as DesktopPrismaReadClient;
    const prisma = {
      read: <T>(work: (client: DesktopPrismaReadClient) => Promise<T>) =>
        work(reader),
    } as DesktopPrisma;

    const snapshot = await readBranchListSnapshot(prisma, {});

    assert.equal(transactionCalls, 1);
    assert.deepEqual(snapshot, {
      linkRows: [],
      prRows: [],
      commitRows: [],
      tokenRows: [],
      activityRows: [],
      sessionBranchCountEntries: [],
    });
  });

  test("rejects a snapshot whose eligible cohort exceeds the shared row budget", async () => {
    const overBudget = Array.from(
      { length: BRANCH_LIST_COMPLETE_COHORT_MAX_ROWS + 1 },
      (_, index) => link({ branch_name: `feature/${index}` })
    );
    const transaction = {
      sessionArtifactLink: { findMany: () => Promise.resolve([]) },
      $queryRawUnsafe: () => Promise.resolve(overBudget),
    } as unknown as DesktopPrismaReader;
    const reader = {
      $transaction: <T>(work: (client: DesktopPrismaReader) => Promise<T>) =>
        work(transaction),
    } as DesktopPrismaReadClient;
    const prisma = {
      read: <T>(work: (client: DesktopPrismaReadClient) => Promise<T>) =>
        work(reader),
    } as DesktopPrisma;

    await assert.rejects(
      readBranchListSnapshot(prisma, {}),
      (error: unknown) =>
        error instanceof ZodError &&
        error.issues.some(
          (issue) =>
            issue.code === "too_big" &&
            issue.maximum === BRANCH_LIST_COMPLETE_COHORT_MAX_ROWS
        )
    );
  });

  test("rejects unknown request fields and malformed response envelopes", () => {
    assert.throws(() =>
      branchListSnapshotRequestSchema.parse({ callback: "not clone safe" })
    );
    assert.throws(() =>
      branchListSnapshotRequestSchema.parse({
        eligibleBranchIds: [],
        denominatorEligibleBranchIds: [],
      })
    );
    assert.throws(() =>
      parseBranchListSnapshot({ linkRows: [], prRows: [], commitRows: [] })
    );
  });

  test("a concurrent writer cannot split rows and counts across snapshots", async () => {
    const workDir = mkdtempSync(path.join(tmpdir(), "branch-list-snapshot-"));
    const dbUrl = `file:${path.join(workDir, "snapshot.sqlite")}`;
    const reader = createClient({ url: dbUrl, intMode: "number" });
    const writer = createClient({ url: dbUrl, intMode: "number" });
    try {
      await reader.execute("PRAGMA journal_mode=WAL");
      await reader.execute("CREATE TABLE branches (id TEXT PRIMARY KEY)");
      await reader.execute("INSERT INTO branches (id) VALUES ('before')");
      const transaction = await reader.transaction("read");
      try {
        const rows = await transaction.execute(
          "SELECT id FROM branches ORDER BY id"
        );
        await writer.execute("INSERT INTO branches (id) VALUES ('during')");
        const total = await transaction.execute(
          "SELECT COUNT(*) AS count FROM branches"
        );
        assert.deepEqual(
          rows.rows.map((row) => row.id),
          ["before"]
        );
        assert.equal(Number(total.rows[0]?.count), 1);
        await transaction.commit();
      } finally {
        transaction.close();
      }
      const after = await reader.execute(
        "SELECT COUNT(*) AS count FROM branches"
      );
      assert.equal(Number(after.rows[0]?.count), 2);
    } finally {
      reader.close();
      writer.close();
      rmSync(workDir, { recursive: true, force: true });
    }
  });

  test("derives eligibility from its own link rows inside the snapshot", async () => {
    await withAcDb(async (db) => {
      const s = seeder(db);
      const published = await s.branch({
        branch: "feature/published",
        firstPushedAt: "2026-06-01T00:10:00.000Z",
      });
      const unpublished = await s.branch({ branch: "feature/unpublished" });
      await s.session("s1");
      await s.link({
        session: "s1",
        artifactId: published,
        method: "git_push",
      });
      await s.link({
        session: "s1",
        artifactId: unpublished,
        method: "git_commit",
      });
      await s.tokens("s1", 100);

      const snapshot = await readBranchListSnapshot(db.prisma, {});

      assert.deepEqual(
        snapshot.tokenRows.map((row) => row.branchName),
        ["feature/published"]
      );
      assert.deepEqual(
        snapshot.tokenRows.map((row) => row.inputTokens),
        [100]
      );
      assert.deepEqual(snapshot.sessionBranchCountEntries, [["s1", 1]]);
      assert.ok(
        snapshot.linkRows.some(
          (row) => row.branchName === "feature/unpublished"
        )
      );
    });
  });

  test("skips the token and session-count reads when only facets are wanted", async () => {
    await withAcDb(async (db) => {
      const s = seeder(db);
      const artifactId = await s.branch({
        branch: "feature/x",
        firstPushedAt: "2026-06-01T00:10:00.000Z",
      });
      await s.session("s1");
      await s.link({ session: "s1", artifactId, method: "git_push" });
      await s.tokens("s1", 100);
      const full = await readBranchListSnapshot(db.prisma, {});
      const facetsOnly = await readBranchListSnapshot(db.prisma, {
        facetsOnly: true,
      });

      assert.equal(full.tokenRows.length, 1);
      assert.deepEqual(full.sessionBranchCountEntries, [["s1", 1]]);
      assert.deepEqual(facetsOnly.tokenRows, []);
      assert.deepEqual(facetsOnly.sessionBranchCountEntries, []);
      assert.deepEqual(facetsOnly.linkRows, full.linkRows);
    });
  });
});
