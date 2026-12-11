import { randomUUID } from "node:crypto";
import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  SessionArtifactLinkKind,
  type SyncedArtifactRef,
} from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { PRODUCTION_STORYBOOK_BASE_URL } from "@repo/api/src/types/storybook-origins";
import { type TransactionClient, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  autoRollbackTransaction,
  createTestOrganization,
} from "@/__tests__/utils/db-helpers";
import { persistArtifactLinks } from "./slug-links";
import { persistSessionStorybookStoryLinks } from "./storybook-story-links";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;
const CONTRIBUTED_AT = new Date("2026-11-20T00:00:00.000Z");
const BADGE = "primitives-badge--default";
const BADGE_ERROR = "primitives-badge--error";
const CARD = "primitives-card--default";
// ISS-14805 ruling (Marisol Ashgrove, 2026-11-30): "story links do roll up", so
// a session links the component, keyed as ISS-14843 keys a component link.
const BADGE_COMPONENT = "primitives-badge";
const CARD_COMPONENT = "primitives-card";

const builtRef = (storyId: string): SyncedArtifactRef => ({
  kind: ArtifactRefTargetKind.StorybookStory,
  storyId,
  deploymentUrl: PRODUCTION_STORYBOOK_BASE_URL,
  method: ArtifactRefMethod.UrlInMessage,
  relation: ArtifactRefRelation.Input,
  observedAt: "2026-11-19T00:00:00.000Z",
});

const writtenRef = (storyId: string): SyncedArtifactRef => ({
  kind: ArtifactRefTargetKind.StorybookStory,
  storyId,
  branchName: "vibe/badge",
  method: ArtifactRefMethod.StoryFileWrite,
  relation: ArtifactRefRelation.Created,
  observedAt: "2026-11-19T01:00:00.000Z",
});

async function createSession(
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

function persist(
  tx: TransactionClient,
  organizationId: string,
  sessionArtifactId: string,
  artifactRefs: SyncedArtifactRef[] | undefined,
  shouldReplace = true,
  retractUnsent = true
) {
  return persistSessionStorybookStoryLinks(tx, {
    organizationId,
    sessionArtifactId,
    artifactRefs,
    sessionContributedAt: CONTRIBUTED_AT,
    shouldReplace,
    retractUnsent,
  });
}

async function storyLinks(
  tx: TransactionClient,
  organizationId: string,
  sessionId: string
) {
  const links = await tx.artifactLink.findMany({
    where: { organizationId, sourceId: sessionId },
    select: {
      targetId: true,
      linkType: true,
      metadata: true,
      target: {
        select: {
          type: true,
          storybookStory: {
            select: { storyId: true, branchName: true, deploymentUrl: true },
          },
        },
      },
    },
  });
  return links.sort((a, b) =>
    JSON.stringify(a.target.storybookStory).localeCompare(
      JSON.stringify(b.target.storybookStory)
    )
  );
}

describeIfDb("session story-ref lane (ISS-14805)", () => {
  it("links a session to one shared component artifact per reference and replaces the set", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      await withDb(async (tx) => {
        const first = await createSession(tx, organizationId);
        const second = await createSession(tx, organizationId);

        await persist(tx, organizationId, first, [
          builtRef(BADGE),
          { ...builtRef(BADGE), relation: ArtifactRefRelation.Output },
          writtenRef(BADGE),
          builtRef(BADGE_ERROR),
          builtRef(BADGE_COMPONENT),
          builtRef(CARD),
        ]);
        await persist(tx, organizationId, second, [builtRef(BADGE)]);

        const links = await storyLinks(tx, organizationId, first);
        expect(
          links.map((link) => [
            link.target.type,
            link.target.storybookStory,
            link.metadata,
          ])
        ).toEqual([
          [
            ArtifactType.StorybookStory,
            {
              storyId: BADGE_COMPONENT,
              branchName: "vibe/badge",
              deploymentUrl: null,
            },
            {
              linkKind: SessionArtifactLinkKind.SessionStorybookStory,
              method: ArtifactRefMethod.StoryFileWrite,
              relation: ArtifactRefRelation.Created,
            },
          ],
          [
            ArtifactType.StorybookStory,
            {
              storyId: BADGE_COMPONENT,
              branchName: null,
              deploymentUrl: PRODUCTION_STORYBOOK_BASE_URL,
            },
            {
              linkKind: SessionArtifactLinkKind.SessionStorybookStory,
              method: ArtifactRefMethod.UrlInMessage,
              relation: ArtifactRefRelation.Output,
            },
          ],
          [
            ArtifactType.StorybookStory,
            {
              storyId: CARD_COMPONENT,
              branchName: null,
              deploymentUrl: PRODUCTION_STORYBOOK_BASE_URL,
            },
            {
              linkKind: SessionArtifactLinkKind.SessionStorybookStory,
              method: ArtifactRefMethod.UrlInMessage,
              relation: ArtifactRefRelation.Input,
            },
          ],
        ]);
        const [secondLink] = await storyLinks(tx, organizationId, second);
        expect(secondLink?.targetId).toBe(links[1]?.targetId);

        await persist(tx, organizationId, first, undefined);
        expect(await storyLinks(tx, organizationId, first)).toHaveLength(3);

        // The slug lane's sweep must leave this lane's links alone.
        await persistArtifactLinks(
          tx,
          organizationId,
          first,
          [],
          new Map(),
          CONTRIBUTED_AT
        );
        expect(await storyLinks(tx, organizationId, first)).toHaveLength(3);

        // A delayed retry older than the stored snapshot changes nothing.
        await persist(tx, organizationId, first, [builtRef(CARD)], false);
        expect(await storyLinks(tx, organizationId, first)).toHaveLength(3);

        await persist(tx, organizationId, first, [builtRef(CARD)]);
        const replaced = await storyLinks(tx, organizationId, first);
        expect(
          replaced.map((link) => link.target.storybookStory?.storyId)
        ).toEqual([CARD_COMPONENT]);
        expect(replaced[0]?.linkType).toBe(LinkType.RelatesTo);
      });
    });
  });

  it("adds a later page of paged refs without retracting the earlier pages' links", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      await withDb(async (tx) => {
        const session = await createSession(tx, organizationId);

        await persist(tx, organizationId, session, [builtRef(BADGE)]);
        await persist(
          tx,
          organizationId,
          session,
          [builtRef(CARD)],
          true,
          false
        );

        expect(
          (await storyLinks(tx, organizationId, session)).map(
            (link) => link.target.storybookStory?.storyId
          )
        ).toEqual([BADGE_COMPONENT, CARD_COMPONENT]);
      });
    });
  });

  it("keeps the stronger relation when one component's refs fall on both sides of a page boundary", async () => {
    await autoRollbackTransaction(async () => {
      const organizationId = await createTestOrganization();
      await withDb(async (tx) => {
        const outputRef: SyncedArtifactRef = {
          ...builtRef(BADGE),
          method: ArtifactRefMethod.StoryFileWrite,
          relation: ArtifactRefRelation.Output,
        };
        const strongerFirst = await createSession(tx, organizationId);
        await persist(tx, organizationId, strongerFirst, [outputRef]);
        await persist(
          tx,
          organizationId,
          strongerFirst,
          [builtRef(BADGE_ERROR)],
          true,
          false
        );
        const weakerFirst = await createSession(tx, organizationId);
        await persist(tx, organizationId, weakerFirst, [builtRef(BADGE)]);
        await persist(
          tx,
          organizationId,
          weakerFirst,
          [outputRef],
          true,
          false
        );

        for (const session of [strongerFirst, weakerFirst]) {
          const links = await storyLinks(tx, organizationId, session);
          expect(links.map((link) => link.metadata)).toEqual([
            expect.objectContaining({
              method: ArtifactRefMethod.StoryFileWrite,
              relation: ArtifactRefRelation.Output,
            }),
          ]);
        }
      });
    });
  });
});
