import type { Prisma } from "@repo/database";
import { describe, expect, it, vi } from "vitest";
import { BranchCandidateActivity } from "./branch-candidate-activity-sql";
import { getBranchCandidateSnapshots } from "./branch-candidate-read";

const STORED_BOUND =
  /AND \(b\.last_activity_at IS NULL OR b\.last_activity_at > \$(\d+) OR b\.last_activity_at <= \$(\d+)\)/;
const FULL_CORPUS_BATCH_SIZE = 5000;
const ORGANIZATION_ID = "11111111-1111-4111-8111-111111111111";

describe("getBranchCandidateSnapshots keyset continuation", () => {
  it("bounds a Stored continuation by the cursor's stored instant", async () => {
    const evaluationNow = new Date("2026-08-20T12:00:00.000Z");
    const cursorInstant = new Date("2026-08-19T08:00:00.000Z");
    const statements = await readTwoPages(
      BranchCandidateActivity.Stored,
      evaluationNow,
      cursorInstant
    );

    expect(statements).toHaveLength(2);
    expect(statements[0]?.text).not.toMatch(STORED_BOUND);
    const continuation = statements[1];
    const bound = continuation?.text.match(STORED_BOUND);
    expect(bound).not.toBeNull();
    const [, nowParameter, cursorParameter] = bound ?? [];
    expect(continuation?.values[Number(nowParameter) - 1]).toEqual(
      evaluationNow
    );
    expect(continuation?.values[Number(cursorParameter) - 1]).toEqual(
      cursorInstant
    );
  });

  it("adds no stored bound to a Live continuation", async () => {
    const statements = await readTwoPages(
      BranchCandidateActivity.Live,
      new Date("2026-08-20T12:00:00.000Z"),
      new Date("2026-08-19T08:00:00.000Z")
    );

    expect(statements).toHaveLength(2);
    expect(statements[1]?.text).not.toMatch(STORED_BOUND);
    expect(statements[1]?.text).not.toContain("b.last_activity_at");
  });
});

async function readTwoPages(
  activity: BranchCandidateActivity,
  evaluationNow: Date,
  lastInstant: Date
): Promise<Prisma.Sql[]> {
  const firstPage = Array.from(
    { length: FULL_CORPUS_BATCH_SIZE },
    (_, index) => ({
      id: `00000000-0000-4000-8000-${index.toString().padStart(12, "0")}`,
      repositorySortKey: "acme/repo",
      branchSortKey: `branch-${index.toString().padStart(4, "0")}`,
      lastActivityAt:
        index === FULL_CORPUS_BATCH_SIZE - 1 ? lastInstant : evaluationNow,
    })
  );
  const queryRaw = vi
    .fn()
    .mockResolvedValueOnce(firstPage)
    .mockResolvedValueOnce([]);
  await getBranchCandidateSnapshots(
    { $queryRaw: queryRaw },
    ORGANIZATION_ID,
    { limit: 1, offset: 0, evaluationNow },
    activity
  );
  return queryRaw.mock.calls.map(([statement]): Prisma.Sql => statement);
}
