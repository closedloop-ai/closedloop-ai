import { randomUUID } from "node:crypto";
import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { type TransactionClient, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  autoRollbackTransaction,
  createTestOrganization,
} from "@/__tests__/utils/db-helpers";
import { retractUnkeptLinks } from "./retract-unkept-links";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;
// ISS-14597: PostgreSQL refuses a statement binding more than 32,767
// parameters (ISS-8185), which a `notIn` over this many kept targets did.
const KEPT_TARGETS = 40_000;

async function createArtifact(
  tx: TransactionClient,
  organizationId: string
): Promise<string> {
  const id = randomUUID();
  await tx.artifact.create({
    data: {
      id,
      organizationId,
      type: ArtifactType.Session,
      name: id,
      status: SESSION_STATUS.INACTIVE,
    },
    select: { id: true },
  });
  return id;
}

describeIfDb("retractUnkeptLinks", () => {
  it("retracts only the unkept link when the kept set is past the bind limit", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      await withDb(async (tx) => {
        const session = await createArtifact(tx, organizationId);
        const kept = await createArtifact(tx, organizationId);
        const stale = await createArtifact(tx, organizationId);
        await tx.artifactLink.createMany({
          data: [kept, stale].map((targetId) => ({
            organizationId,
            sourceId: session,
            targetId,
            linkType: LinkType.RelatesTo,
          })),
        });
        const keptSet = new Set([
          kept,
          ...Array.from({ length: KEPT_TARGETS }, () => randomUUID()),
        ]);

        await retractUnkeptLinks(
          tx,
          { organizationId, sourceId: session, linkType: LinkType.RelatesTo },
          keptSet
        );

        const remaining = await tx.artifactLink.findMany({
          where: { organizationId, sourceId: session },
          select: { targetId: true },
        });
        expect(remaining.map((link) => link.targetId)).toEqual([kept]);
      });
    });
  });

  it("retracts every link the where matches when nothing is kept", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      await withDb(async (tx) => {
        const session = await createArtifact(tx, organizationId);
        const target = await createArtifact(tx, organizationId);
        await tx.artifactLink.createMany({
          data: [
            {
              organizationId,
              sourceId: session,
              targetId: target,
              linkType: LinkType.RelatesTo,
            },
          ],
        });

        await retractUnkeptLinks(
          tx,
          { organizationId, sourceId: session, linkType: LinkType.RelatesTo },
          new Set()
        );

        expect(
          await tx.artifactLink.count({
            where: { organizationId, sourceId: session },
          })
        ).toBe(0);
      });
    });
  });
});
