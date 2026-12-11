import {
  ARTIFACT_LINK_ORIGIN_METADATA_KEY,
  ArtifactLinkOrigin,
  ArtifactType,
  LinkDirection,
  LinkType,
} from "@repo/api/src/types/artifact";
import { isSyncOwnedArtifactLink } from "@repo/api/src/types/artifact-link-ownership";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createReceiptRouteHarness,
  receiptRouteParams,
  receiptRouteRequest,
} from "@/__tests__/support/lib/operation-receipt-route.test-helpers";

vi.mock("@/lib/attribution-evidence-policy-feature", async (importOriginal) =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteFlagMock(await importOriginal())
);
vi.mock("@/lib/auth/with-any-auth", async () =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteAuthMock()
);
vi.mock("@vercel/functions", async () =>
  (
    await import("@/__tests__/support/lib/operation-receipt-route.test-mocks")
  ).receiptRouteWaitUntilMock()
);

import { NOT_MANUAL_ORIGIN_LINK_WHERE } from "@/app/agent-sessions/service/artifact-links/slug-links";
import { stampArtifactLinkOrigin } from "@/app/artifact-links/link-origin-stamp";
import { windowForCursor } from "@/app/artifact-links/resolved-page";
import { POST as createLink } from "@/app/artifact-links/route";
import { artifactLinksService } from "@/app/artifact-links/service";

const harness = createReceiptRouteHarness();

describe.skipIf(!keys().DATABASE_URL)(
  "artifact link origin (ISS-12860)",
  () => {
    afterEach(async () => {
      await harness.cleanup();
    });

    it("returns a POSTed link's manual origin and source to the resolved read", async () => {
      const world = await harness.seedWorld();
      const sourceId = await harness.seedDocument(world, "Source");
      const targetId = await harness.seedDocument(world, "Target");

      const response = await createLink(
        receiptRouteRequest("POST", "/artifact-links", {
          sourceId,
          targetId,
          linkType: LinkType.RelatesTo,
          metadata: { note: "x" },
        }),
        receiptRouteParams({})
      );
      expect(response.status).toBe(200);

      const { items } = await artifactLinksService.findResolvedLinksPage(
        world.organizationId,
        sourceId,
        LinkDirection.Both,
        windowForCursor()
      );
      expect(items).toHaveLength(1);
      const [link] = items;
      expect(link?.metadata).toEqual({
        note: "x",
        [ARTIFACT_LINK_ORIGIN_METADATA_KEY]: ArtifactLinkOrigin.Manual,
      });
      expect(link?.source).toMatchObject({
        id: sourceId,
        type: ArtifactType.Document,
      });
      expect(link && isSyncOwnedArtifactLink(link)).toBe(false);
    });

    it("merges a stamped origin over existing metadata, scoped to the organization", async () => {
      const world = await harness.seedWorld();
      const sourceId = await harness.seedDocument(world, "Source");
      const targetId = await harness.seedDocument(world, "Target");
      const link = await withDb((db) =>
        db.artifactLink.create({
          data: {
            organizationId: world.organizationId,
            sourceId,
            targetId,
            linkType: LinkType.Produces,
            metadata: { note: "kept" },
          },
          select: { id: true },
        })
      );
      const otherWorld = await harness.seedWorld();

      await withDb.tx((tx) =>
        stampArtifactLinkOrigin(
          tx,
          otherWorld.organizationId,
          link.id,
          ArtifactLinkOrigin.GithubBranchLineage
        )
      );
      expect(await readMetadata(link.id)).toEqual({ note: "kept" });

      await withDb.tx((tx) =>
        stampArtifactLinkOrigin(
          tx,
          world.organizationId,
          link.id,
          ArtifactLinkOrigin.GithubBranchLineage
        )
      );
      expect(await readMetadata(link.id)).toEqual({
        note: "kept",
        [ARTIFACT_LINK_ORIGIN_METADATA_KEY]:
          ArtifactLinkOrigin.GithubBranchLineage,
      });
    });

    it("keeps the first sync-owned origin when a second writer re-asserts the edge", async () => {
      const world = await harness.seedWorld();
      const sourceId = await harness.seedDocument(world, "Source");
      const targetId = await harness.seedDocument(world, "Target");
      const link = await withDb((db) =>
        db.artifactLink.create({
          data: {
            organizationId: world.organizationId,
            sourceId,
            targetId,
            linkType: LinkType.Produces,
          },
          select: { id: true },
        })
      );

      for (const origin of [
        ArtifactLinkOrigin.GithubBranchLineage,
        ArtifactLinkOrigin.GithubPullRequestReference,
      ]) {
        await withDb.tx((tx) =>
          stampArtifactLinkOrigin(tx, world.organizationId, link.id, origin)
        );
      }

      expect(await readMetadata(link.id)).toEqual({
        [ARTIFACT_LINK_ORIGIN_METADATA_KEY]:
          ArtifactLinkOrigin.GithubBranchLineage,
      });
    });

    it("excludes only manual links from the slug sweep's origin arm, including rows with no origin", async () => {
      const world = await harness.seedWorld();
      const sourceId = await harness.seedDocument(world, "Source");
      const metadataByTitle = {
        noMetadata: undefined,
        noOrigin: { method: "slug" },
        manual: {
          [ARTIFACT_LINK_ORIGIN_METADATA_KEY]: ArtifactLinkOrigin.Manual,
        },
        synced: {
          [ARTIFACT_LINK_ORIGIN_METADATA_KEY]:
            ArtifactLinkOrigin.GithubDeployment,
        },
      };
      const targetIdByTitle = new Map<string, string>();
      for (const [title, metadata] of Object.entries(metadataByTitle)) {
        const targetId = await harness.seedDocument(world, title);
        targetIdByTitle.set(title, targetId);
        await withDb((db) =>
          db.artifactLink.create({
            data: {
              organizationId: world.organizationId,
              sourceId,
              targetId,
              linkType: LinkType.RelatesTo,
              ...(metadata ? { metadata } : {}),
            },
            select: { id: true },
          })
        );
      }

      const matched = await withDb((db) =>
        db.artifactLink.findMany({
          where: {
            organizationId: world.organizationId,
            sourceId,
            ...NOT_MANUAL_ORIGIN_LINK_WHERE,
          },
          select: { targetId: true },
        })
      );

      expect(new Set(matched.map((row) => row.targetId))).toEqual(
        new Set([
          targetIdByTitle.get("noMetadata"),
          targetIdByTitle.get("noOrigin"),
          targetIdByTitle.get("synced"),
        ])
      );
    });
  }
);

async function readMetadata(linkId: string) {
  const row = await withDb((db) =>
    db.artifactLink.findUnique({
      where: { id: linkId },
      select: { metadata: true },
    })
  );
  return row?.metadata;
}
