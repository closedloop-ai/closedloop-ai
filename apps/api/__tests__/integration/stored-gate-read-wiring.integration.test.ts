import { BranchParticipationKind } from "@repo/api/src/types/branch";
import {
  BRANCH_LIST_SERVER_PAGE_SIZE,
  BranchListPageMode,
} from "@repo/api/src/types/branch-list-contract";
import { BranchProductEligibility } from "@repo/api/src/types/branch-product-eligibility";
import { CommentTargetType } from "@repo/api/src/types/comment";
import { Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  type CommentTestOrg,
  seedCommentTestOrg,
} from "@/__tests__/support/comments/comment-service.test-fixtures";
import { drainUntilQuiescent } from "@/__tests__/support/stored-values/drain-until-quiescent";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import { branchProductEligibilityService } from "@/app/branches/branch-product-eligibility-service";
import { branchReadService } from "@/app/branches/branch-read-service";
import { traceCommentsService } from "@/app/trace-comments/service";

const organizations = createCommittedTestOrganizationTracker();
const GATE_PARTS = [
  "has_wrote_session",
  "verified_publication",
  "repository_authority_eligible",
] as const;

type Existence = {
  legacyList: boolean;
  serverList: boolean;
  detail: boolean;
  projectTree: boolean;
  comments: boolean;
};

const EXISTS: Existence = {
  legacyList: true,
  serverList: true,
  detail: true,
  projectTree: true,
  comments: true,
};
const ABSENT: Existence = {
  legacyList: false,
  serverList: false,
  detail: false,
  projectTree: false,
  comments: false,
};

async function readExistence(org: CommentTestOrg): Promise<Existence> {
  const { organizationId } = org;
  const branchId = org.branch.artifactId;
  const [legacy, server, detail, tree, comments] = await Promise.all([
    branchReadService.listBranches(organizationId, { limit: 10, offset: 0 }),
    branchReadService.listBranches(organizationId, {
      limit: BRANCH_LIST_SERVER_PAGE_SIZE,
      offset: 0,
      pageMode: BranchListPageMode.Server,
    }),
    branchReadService.getBranchDetail(organizationId, branchId),
    branchProductEligibilityService.findByIds(organizationId, [branchId]),
    traceCommentsService.list({
      organizationId,
      userId: org.author.userId,
      target: { type: CommentTargetType.Branch, id: branchId },
    }),
  ]);
  return {
    legacyList: legacy.items.some((item) => item.id === branchId),
    serverList: server.items.some((item) => item.id === branchId),
    detail: detail?.id === branchId,
    projectTree: tree.get(branchId) === BranchProductEligibility.Eligible,
    comments: comments !== null,
  };
}

function setStoredGatePart(
  branchId: string,
  part: (typeof GATE_PARTS)[number],
  value: boolean
): Promise<number> {
  return withDb((db) =>
    db.$executeRaw(Prisma.sql`
      UPDATE branch_detail SET ${Prisma.raw(`"${part}"`)} = ${value}
      WHERE artifact_id = ${branchId}::uuid
    `)
  );
}

describe.skipIf(!keys().DATABASE_URL)("stored Product gate read wiring", () => {
  afterEach(() => organizations.cleanup());

  it.each(GATE_PARTS)(
    "list, detail, project tree and comments follow a tampered %s",
    async (part) => {
      const org = await seedCommentTestOrg(organizations);
      expect(await readExistence(org)).toEqual(EXISTS);

      expect(await setStoredGatePart(org.branch.artifactId, part, false)).toBe(
        1
      );
      expect(await readExistence(org)).toEqual(ABSENT);

      expect(await setStoredGatePart(org.branch.artifactId, part, true)).toBe(
        1
      );
      expect(await readExistence(org)).toEqual(EXISTS);
    }
  );

  it("every surface keeps a Branch whose Wrote input is revoked until the drain recomputes the gate", async () => {
    const org = await seedCommentTestOrg(organizations);
    const { organizationId } = org;
    const branchId = org.branch.artifactId;
    expect(await readExistence(org)).toEqual(EXISTS);

    const revoked = await withDb((db) =>
      db.artifactLink.deleteMany({
        where: {
          organizationId,
          targetId: branchId,
          branchParticipation: BranchParticipationKind.Wrote,
        },
      })
    );
    expect(revoked.count).toBeGreaterThan(0);
    expect(await readExistence(org)).toEqual(EXISTS);

    await drainUntilQuiescent();
    expect(await readExistence(org)).toEqual(ABSENT);
  });
});
