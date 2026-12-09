import { randomUUID } from "node:crypto";
import {
  ARTIFACT_LINK_ORIGIN_METADATA_KEY,
  ArtifactLinkOrigin,
  ArtifactType,
  LinkType,
} from "@repo/api/src/types/artifact";
import { isSyncOwnedArtifactLink } from "@repo/api/src/types/artifact-link-ownership";
import {
  ArtifactRefMethod,
  ArtifactRefTargetKind,
} from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  autoRollbackTransaction,
  createTestOrganization,
} from "@/__tests__/utils/db-helpers";
import { parseProtoSafeJsonObject } from "@/lib/json-schema";
import { persistArtifactLinks } from "./slug-links";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

describeIfDb("slug lane takeover of a manual link (ISS-12860)", () => {
  it("makes a manual session link sync-owned once the slug lane re-asserts the pair", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      const sessionId = randomUUID();
      const documentId = randomUUID();
      const slug = "ISS-1";
      await withDb(async (tx) => {
        await tx.artifact.createMany({
          data: [
            { id: sessionId, type: ArtifactType.Session },
            { id: documentId, type: ArtifactType.Document },
          ].map(({ id, type }) => ({
            id,
            organizationId,
            type,
            name: id,
            status: SESSION_STATUS.INACTIVE,
          })),
        });
        await tx.artifactLink.create({
          data: {
            organizationId,
            sourceId: sessionId,
            targetId: documentId,
            linkType: LinkType.RelatesTo,
            metadata: {
              note: "kept",
              [ARTIFACT_LINK_ORIGIN_METADATA_KEY]: ArtifactLinkOrigin.Manual,
            },
          },
          select: { id: true },
        });

        await persistArtifactLinks(
          tx,
          organizationId,
          sessionId,
          [
            {
              kind: ArtifactRefTargetKind.ClosedloopArtifact,
              slug,
              method: ArtifactRefMethod.McpToolCall,
              isPrimary: true,
            },
          ],
          new Map([[slug, documentId]]),
          new Date("2026-10-28T00:00:00.000Z")
        );

        const links = await tx.artifactLink.findMany({
          where: { organizationId, sourceId: sessionId },
          select: { linkType: true, metadata: true },
        });
        expect(links).toHaveLength(1);
        const [link] = links;
        expect(link?.metadata).toMatchObject({
          note: "kept",
          method: ArtifactRefMethod.McpToolCall,
        });
        expect(link?.metadata).not.toHaveProperty(
          ARTIFACT_LINK_ORIGIN_METADATA_KEY
        );
        expect(
          link &&
            isSyncOwnedArtifactLink({
              linkType: link.linkType,
              metadata: parseProtoSafeJsonObject(link.metadata),
              source: { type: ArtifactType.Session },
            })
        ).toBe(true);
      });
    });
  });
});
