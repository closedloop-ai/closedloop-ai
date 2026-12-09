import { describe, expect, it, vi } from "vitest";
import {
  readBranchCommitRowsForSessions,
  readDistinctBranchKeyRows,
  readSessionBranchCounts,
} from "../src/main/database/branch-reads.js";
import { AC_T0, seeder, withAcDb } from "./branch-reads-ac-test-helpers.js";

describe("readDistinctBranchKeyRows duplicate collapse", () => {
  it("collapses two artifacts for one repo-less branch and keeps the published evidence", async () => {
    await withAcDb(async (db) => {
      const seed = seeder(db);
      await seed.session("s1");
      const unpublished = await seed.branch({ branch: "dup", repo: null });
      const published = await seed.branch({
        branch: "dup",
        repo: null,
        firstPushedAt: AC_T0,
      });
      await seed.link({
        session: "s1",
        artifactId: unpublished,
        method: "git_commit",
      });
      await seed.link({
        session: "s1",
        artifactId: published,
        method: "git_commit",
      });

      const keys = await readDistinctBranchKeyRows(db.prisma);

      expect(keys).toEqual([
        { repoFullName: null, branchName: "dup", hasLocalPublication: true },
      ]);
    });
  });
});

describe("readSessionBranchCounts without denominator keys", () => {
  it("counts every active-write branch per session when no eligibility list is given", async () => {
    await withAcDb(async (db) => {
      const seed = seeder(db);
      await seed.session("s1");
      await seed.session("s2");
      const alpha = await seed.branch({ branch: "alpha" });
      const beta = await seed.branch({ branch: "beta" });
      await seed.link({ session: "s1", artifactId: alpha, method: "git_push" });
      await seed.link({ session: "s1", artifactId: beta, method: "git_push" });
      await seed.link({ session: "s2", artifactId: alpha, method: "git_push" });

      const counts = await readSessionBranchCounts(db.prisma, [
        "s1",
        "s2",
        "s1",
      ]);

      expect([...counts.entries()].sort()).toEqual([
        ["s1", 2],
        ["s2", 1],
      ]);
    });
  });

  it("returns an empty map for an empty eligibility list without reading", async () => {
    await withAcDb(async (db) => {
      const seed = seeder(db);
      await seed.session("s1");
      const alpha = await seed.branch({ branch: "alpha" });
      await seed.link({ session: "s1", artifactId: alpha, method: "git_push" });

      const query = vi.spyOn(db.prisma.client, "$queryRawUnsafe");

      const counts = await readSessionBranchCounts(db.prisma, ["s1"], []);

      expect(counts.size).toBe(0);
      expect(query).not.toHaveBeenCalled();
      query.mockRestore();
    });
  });
});

describe("readBranchCommitRowsForSessions", () => {
  it("returns no rows for an empty session list", async () => {
    await withAcDb(async (db) => {
      const rows = await readBranchCommitRowsForSessions(db.prisma, [], {
        repoFullName: "acme/web",
        branchName: "alpha",
      });
      expect(rows).toEqual([]);
    });
  });
});
