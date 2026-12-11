import assert from "node:assert/strict";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListPageMode,
  BranchListSortDirection,
  BranchListSortKey,
} from "@repo/api/src/types/branch-list-contract.js";
import { ArtifactRefRelation } from "@repo/api/src/types/session-artifact-link";
import { afterEach, describe, test, vi } from "vitest";
import { getSharedBranchesServerPage } from "../src/main/branch/shared-branches-api.js";
import { readBranchListSnapshot } from "../src/main/database/branch-list-snapshot-read.js";
import { type AcDb, seeder, withAcDb } from "./branch-reads-ac-test-helpers.js";

vi.mock(
  "../src/main/branch/shared-branches-default-eligibility.js",
  async (importOriginal) =>
    (
      await import("./helpers/complete-eligibility-snapshot.js")
    ).withCompleteEligibility(await importOriginal())
);

const SERVER_REQUEST = {
  pageMode: BranchListPageMode.Server,
  limit: BRANCH_LIST_SERVER_PAGE_SIZE,
  offset: 0,
  sortKey: BranchListSortKey.Name,
  sortDir: BranchListSortDirection.Asc,
} as const;

const PUSHED_AT = "2026-06-01T00:10:00.000Z";

describe("Desktop Branches server page: snapshot vs per-read parity (ISS-13644)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  test("a shared session across branches, a null repo, duplicate links and an unpublished branch", async () => {
    await withAcDb(async (db) => {
      await seedMixedCorpus(db);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(new Date("2026-06-22T00:00:00.000Z"));

      const viaSnapshot = await getSharedBranchesServerPage(
        db,
        SERVER_REQUEST,
        (request) => readBranchListSnapshot(db.prisma, request)
      );
      const perRead = await getSharedBranchesServerPage(db, SERVER_REQUEST);

      assert.deepEqual(
        viaSnapshot.items.map((item) => item.branchName),
        ["feature/a", "feature/b", "feature/null-repo"]
      );
      assert.equal(viaSnapshot.total, 3);
      assert.deepEqual(viaSnapshot.sessionBranchCount, {
        dup: 1,
        lone: 1,
        shared: 2,
      });
      assert.deepEqual(viaSnapshot, perRead);
    });
  });
});

async function seedMixedCorpus(db: AcDb) {
  const s = seeder(db);
  const a = await s.branch({ branch: "feature/a", firstPushedAt: PUSHED_AT });
  const b = await s.branch({ branch: "feature/b", firstPushedAt: PUSHED_AT });
  const nullRepo = await s.branch({
    branch: "feature/null-repo",
    repo: null,
    firstPushedAt: PUSHED_AT,
  });
  const unpublished = await s.branch({ branch: "feature/unpublished" });
  for (const session of ["shared", "dup", "lone"]) {
    await s.session(session);
  }
  await s.link({ session: "shared", artifactId: a, method: "git_push" });
  await s.link({ session: "shared", artifactId: b, method: "git_push" });
  await s.link({
    session: "shared",
    artifactId: unpublished,
    method: "git_commit",
  });
  await s.link({ session: "dup", artifactId: a, method: "git_push" });
  await s.link({
    session: "dup",
    artifactId: a,
    method: "gh_pr_create",
    relation: ArtifactRefRelation.Created,
  });
  await s.link({ session: "lone", artifactId: nullRepo, method: "git_push" });
  await s.tokens("shared", 100);
  await s.tokens("dup", 40);
  await s.tokens("lone", 10);
}
