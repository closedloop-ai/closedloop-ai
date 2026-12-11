import { randomUUID } from "node:crypto";
import { LinkType } from "@repo/api/src/types/artifact";
import { BranchParticipationKind } from "@repo/api/src/types/branch";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import { seedBranch } from "@/__tests__/support/branches/contributor-parity.test-fixtures";
import {
  matching,
  observeStatements,
} from "@/__tests__/support/db-statement-observer";
import {
  createCommittedTestOrganizationTracker,
  createTestSessionDetail,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import {
  RAW_SESSION_USAGE_BRANCH_ID_THRESHOLD,
  readSessionUsageLinks,
  type SessionUsageLink,
} from "./session-usage-link-read";

/**
 * ISS-15067: both paths of `readSessionUsageLinks` return links in the raw
 * path's total order, `(target_id, source_id, id)`. The links are inserted in
 * the reverse of that order and each branch's sources interleave the other's,
 * so no access path over `artifact_links` (heap order, a target-leading index,
 * or a source-leading one) returns that order without an ORDER BY.
 */

const tracker = createCommittedTestOrganizationTracker();

type LinkKey = { targetId: string; sourceId: string };

type ReadPath = { rawStatements: number; prismaStatements: number };

describe.skipIf(!keys().DATABASE_URL)(
  "readSessionUsageLinks link order (ISS-15067)",
  () => {
    afterEach(() => tracker.cleanup());

    it("returns links in (target_id, source_id, id) order below the raw-path threshold", async () => {
      const fixture = await seedLinksAgainstKeyOrder();

      const read = await readLinks(fixture.organizationId, fixture.branchIds);

      expect(fixture.branchIds.length).toBeLessThan(
        RAW_SESSION_USAGE_BRANCH_ID_THRESHOLD
      );
      expect(read.path).toEqual(PRISMA_PATH);
      expect(linkKeys(read.links)).toEqual(fixture.keyOrder);
    });

    it("returns the same order through the Prisma and raw paths", async () => {
      const fixture = await seedLinksAgainstKeyOrder();
      const rawPathBranchIds = [
        ...fixture.branchIds,
        ...Array.from(
          {
            length:
              RAW_SESSION_USAGE_BRANCH_ID_THRESHOLD - fixture.branchIds.length,
          },
          () => randomUUID()
        ),
      ];

      const prismaRead = await readLinks(
        fixture.organizationId,
        fixture.branchIds
      );
      const rawRead = await readLinks(fixture.organizationId, rawPathBranchIds);

      expect(prismaRead.path).toEqual(PRISMA_PATH);
      expect(rawRead.path).toEqual(RAW_PATH);
      expect(rawRead.links).toHaveLength(fixture.keyOrder.length);
      expect(linkKeys(prismaRead.links)).toEqual(linkKeys(rawRead.links));
    });
  }
);

async function seedLinksAgainstKeyOrder(): Promise<{
  organizationId: string;
  branchIds: string[];
  keyOrder: LinkKey[];
}> {
  const organizationId = await tracker.create();
  const { id: userId } = await createTestUser(organizationId);
  const [firstBranch, secondBranch] = (
    await Promise.all([
      seedBranch(organizationId, "feature/link-order-a"),
      seedBranch(organizationId, "feature/link-order-b"),
    ])
  ).sort();
  const sessions = (
    await Promise.all(
      [0, 1, 2, 3].map((index) =>
        createTestSessionDetail({
          organizationId,
          userId,
          label: `link-order-${index}`,
        })
      )
    )
  ).sort();
  const keyOrder: LinkKey[] = [
    { targetId: firstBranch, sourceId: sessions[1] },
    { targetId: firstBranch, sourceId: sessions[3] },
    { targetId: secondBranch, sourceId: sessions[0] },
    { targetId: secondBranch, sourceId: sessions[2] },
  ];
  for (const { targetId, sourceId } of [...keyOrder].reverse()) {
    await withDb((db) =>
      db.artifactLink.create({
        data: {
          organizationId,
          sourceId,
          targetId,
          linkType: LinkType.RelatesTo,
          branchParticipation: BranchParticipationKind.Wrote,
          metadata: { linkKind: SessionArtifactLinkKind.SessionBranch },
        },
      })
    );
  }
  return {
    organizationId,
    branchIds: [secondBranch, firstBranch],
    keyOrder,
  };
}

async function readLinks(
  organizationId: string,
  branchIds: string[]
): Promise<{ links: SessionUsageLink[]; path: ReadPath }> {
  const { result, statements } = await observeStatements(() =>
    withDb((db) =>
      readSessionUsageLinks(db, organizationId, branchIds, {
        includeReviewedIdentityEvidence: false,
      })
    )
  );
  return {
    links: result,
    path: {
      rawStatements: matching(statements, RAW_LINK_STATEMENT).length,
      prismaStatements: matching(statements, PRISMA_LINK_STATEMENT).length,
    },
  };
}

function linkKeys(links: readonly SessionUsageLink[]): LinkKey[] {
  return links.map(({ targetId, sourceId }) => ({ targetId, sourceId }));
}

/** The raw read's `$queryRaw` statement over `artifact_links al`. */
const RAW_LINK_STATEMENT = /\bFROM\s+artifact_links\s+al\b/i;
/** The `artifactLink.findMany` statement Prisma issues. */
const PRISMA_LINK_STATEMENT = /\bFROM\s+"public"\."artifact_links"/i;
const PRISMA_PATH: ReadPath = { rawStatements: 0, prismaStatements: 1 };
const RAW_PATH: ReadPath = { rawStatements: 1, prismaStatements: 0 };
