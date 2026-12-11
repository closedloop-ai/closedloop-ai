import { randomUUID } from "node:crypto";
import {
  SESSION_UNKNOWN_COST_BUCKET_ID,
  SessionChangePresenceId,
  SessionPrAssociationId,
} from "@repo/api/src/agent-session-filters";
import { ArtifactType, LinkType } from "@repo/api/src/types/artifact";
import { SUBSCRIPTION_BILLING_MODES } from "@repo/api/src/types/billing-mode";
import { DocumentStatus } from "@repo/api/src/types/document";
import { SessionArtifactLinkKind } from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { type Prisma, withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  HOUR_MS,
  readSessionKeys,
  type SessionSpec,
  type SessionWorld,
  seedKeyedSessions,
  seedSessionWorld,
} from "@/__tests__/integration/session-list-compiled.test-helpers";
import type { AgentSessionListQuery } from "@/app/agent-sessions/validators";

const describeIfDb = keys().DATABASE_URL ? describe : describe.skip;

const NOW = Date.now();
const TIMEOUT_MS = 20_000;
const [SUBSCRIPTION] = SUBSCRIPTION_BILLING_MODES;
const LEGACY_COMPLETED = "completed";
const LEGACY_ABANDONED = "abandoned";

describeIfDb("compiled Sessions list: evidence facets", () => {
  it(
    "admits a session whose only diff is on the branch columns to has_changes, and keeps it out of no_changes",
    async () => {
      const { world, ids } = await seed({ "branch-only": {}, untouched: {} });
      await withDb((db) =>
        db.sessionDetail.update({
          where: { artifactId: ids.get("branch-only") },
          data: { branchLinesAdded: 4 },
          select: { artifactId: true },
        })
      );

      expect({
        hasChanges: await keysFor(world, ids, {
          changePresence: [SessionChangePresenceId.HasChanges],
        }),
        noChanges: await keysFor(world, ids, {
          changePresence: [SessionChangePresenceId.NoChanges],
        }),
      }).toEqual({ hasChanges: ["branch-only"], noChanges: ["untouched"] });
    },
    TIMEOUT_MS
  );

  it(
    "admits a session linked to its PR, with no PR JSON, to has_pr",
    async () => {
      const { world, ids } = await seed({
        "json-pr": { pullRequests: [{ number: 1 }] },
        "linked-pr": {},
        "linked-pr-set": {},
        none: {},
      });
      await linkSession(world, ids.get("linked-pr"), {
        linkKind: SessionArtifactLinkKind.SessionPr,
      });
      await linkSession(world, ids.get("linked-pr-set"), {
        linkKinds: [SessionArtifactLinkKind.SessionPrSet],
      });

      expect({
        hasPr: await keysFor(world, ids, {
          prAssociation: [SessionPrAssociationId.HasPr],
        }),
        noPr: await keysFor(world, ids, {
          prAssociation: [SessionPrAssociationId.NoPr],
        }),
      }).toEqual({
        hasPr: ["json-pr", "linked-pr", "linked-pr-set"],
        noPr: ["none"],
      });
    },
    TIMEOUT_MS
  );

  it(
    "counts a null-billing row and a no-work subscription row as Unknown cost, and a worked subscription as known (ISS-4481)",
    async () => {
      const { world, ids } = await seed({
        "null-billing": { cost: null, billingMode: null, turns: 2 },
        "subscription-idle": { cost: 0, billingMode: SUBSCRIPTION, turns: 0 },
        "subscription-worked": {
          cost: 0,
          billingMode: SUBSCRIPTION,
          turns: 3,
        },
        priced: { cost: 0.5, billingMode: "api", turns: 1 },
      });

      expect(
        await keysFor(world, ids, {
          costBuckets: [SESSION_UNKNOWN_COST_BUCKET_ID],
        })
      ).toEqual(["null-billing", "subscription-idle"]);
    },
    TIMEOUT_MS
  );

  it(
    "keeps the Inactive facet to rows storing inactive, not the retired spellings (ISS-5592)",
    async () => {
      const { world, ids } = await seed({
        inactive: { status: SESSION_STATUS.INACTIVE },
        completed: { status: LEGACY_COMPLETED },
        abandoned: { status: LEGACY_ABANDONED },
      });

      expect(
        await keysFor(world, ids, { statuses: [SESSION_STATUS.INACTIVE] })
      ).toEqual(["inactive"]);
    },
    TIMEOUT_MS
  );
});

async function seed(
  specs: Record<string, Partial<Omit<SessionSpec, "id">>>
): Promise<{ world: SessionWorld; ids: Map<string, string> }> {
  const world = await seedSessionWorld();
  const at = new Date(NOW - HOUR_MS);
  const ids = await seedKeyedSessions(
    world,
    Object.fromEntries(
      Object.entries(specs).map(([key, spec]) => [
        key,
        { startedAt: at, lastActivityAt: at, ...spec },
      ])
    )
  );
  return { world, ids };
}

async function keysFor(
  world: SessionWorld,
  ids: ReadonlyMap<string, string>,
  filters: AgentSessionListQuery
): Promise<string[]> {
  return (await readSessionKeys(world, ids, filters)).sort();
}

async function linkSession(
  world: SessionWorld,
  sessionId: string | undefined,
  metadata: Prisma.InputJsonObject
): Promise<void> {
  if (sessionId === undefined) {
    throw new Error("linkSession: session not seeded");
  }
  await withDb(async (db) => {
    const target = await db.artifact.create({
      data: {
        organizationId: world.organizationId,
        type: ArtifactType.Document,
        name: `pr${randomUUID().slice(0, 8)}`,
        status: DocumentStatus.Draft,
      },
      select: { id: true },
    });
    await db.artifactLink.create({
      data: {
        organizationId: world.organizationId,
        sourceId: sessionId,
        targetId: target.id,
        linkType: LinkType.RelatesTo,
        metadata,
      },
      select: { id: true },
    });
  });
}
