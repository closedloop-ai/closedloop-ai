import {
  CLAIRE_SCHEMA_VERSION,
  ClaireAccessScope,
  ClaireLookupOutcome,
  ClaireMissReason,
  ClairePublishRejectedCode,
  claireLookupValidator,
  clairePublishValidator,
} from "@repo/api/src/types/claire";
import {
  sessionMeshPresenceValidator,
  sessionMeshPublishValidator,
} from "@repo/api/src/types/session-mesh";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { sessionMeshService } from "../service";
import { readClaireInsights } from "../service/claire-insights";
import { claireRetentionService } from "./retention-service";
import { claireService } from "./service";

const organizations = createCommittedTestOrganizationTracker();
const REPOSITORY = "github.com/claire/app";
const OTHER_REPOSITORY = "github.com/claire/other";
const AUTHOR_AGENT = "claude:claire-author";
const READER_AGENT = "claude:claire-reader";
const BYSTANDER_AGENT = "claude:claire-bystander";
const UNRELATED_AGENT = "claude:claire-unrelated";
const PUBLISHED_AT = new Date("2026-12-01T12:00:00.000Z");
const WITHIN_VALIDITY = new Date(PUBLISHED_AT.getTime() + 30_000);
const AFTER_VALIDITY = new Date(PUBLISHED_AT.getTime() + 61_000);
const WORKSPACE = {
  repository: REPOSITORY,
  revision: "rev-1",
  dirty: false,
  configurationHash: "cfg-1",
  directories: ["src/auth"],
};
const SOURCES = [{ path: "src/auth/guard.ts", contentHash: "h-guard" }];
const RESULT = { callers: ["src/routes/a.ts", "src/routes/b.ts"] };
const LEAKED_KEY = "AKIAABCDEFGHIJKLMNOP";
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

type World = { organizationId: string; authorId: string; readerId: string };

describe.skipIf(!keys().DATABASE_URL)(
  "ISS-11142 Claire reasoning cache",
  () => {
    afterEach(async () => {
      vi.restoreAllMocks();
      await organizations.cleanup();
    });

    it("serves a valid hit as an advisory result and records what it avoided", async () => {
      const world = await seedWorld();
      await publish(world);

      const response = await lookup(world, world.readerId, WITHIN_VALIDITY);
      await lookup(world, world.readerId, WITHIN_VALIDITY, {
        workspace: { ...WORKSPACE, revision: "rev-2" },
      });

      expect(response).toMatchObject({
        outcome: ClaireLookupOutcome.Hit,
        advisory: true,
        artifact: {
          accessScope: ClaireAccessScope.Organization,
          analysis: { type: "caller_map", version: 1 },
          result: RESULT,
        },
      });
      const insights = await readClaireInsights(
        world.organizationId,
        new Date(PUBLISHED_AT.getTime() - 60_000),
        new Date()
      );
      expect(insights).toMatchObject({
        lookups: 2,
        hits: 1,
        misses: 1,
        refused: 0,
        hitRate: 0.5,
        missRate: 0.5,
        unsafeReuseRate: 0,
        published: 1,
        reusedArtifacts: 1,
        reuseRate: 1,
        avoidedModelCalls: 3,
        avoidedInputTokens: 12_000,
        avoidedOutputTokens: 800,
        timeSavedMs: 45_000,
        hitsWithoutAuthoringCost: 0,
      });
      expect(insights.avoidedCostUsd).toBeGreaterThan(0);
    });

    it.each([
      ["revision", { ...WORKSPACE, revision: "rev-2" }],
      ["dirty state", { ...WORKSPACE, dirty: true, dirtyStateHash: "d-1" }],
      ["configuration", { ...WORKSPACE, configurationHash: "cfg-2" }],
    ])("misses when the %s changed", async (_name, workspace) => {
      const world = await seedWorld();
      await publish(world);

      expect(
        await lookup(world, world.readerId, WITHIN_VALIDITY, { workspace })
      ).toEqual({
        outcome: ClaireLookupOutcome.Miss,
        reason: ClaireMissReason.NotFound,
      });
    });

    it("misses once the validity window has passed", async () => {
      const world = await seedWorld();
      await publish(world);

      expect(await lookup(world, world.readerId, AFTER_VALIDITY)).toEqual({
        outcome: ClaireLookupOutcome.Miss,
        reason: ClaireMissReason.Expired,
      });
    });

    it("misses safely when validity cannot be established, and refuses to persist it", async () => {
      const world = await seedWorld();
      const unverifiable = { ...WORKSPACE, dirty: true };

      expect(
        await lookup(world, world.readerId, WITHIN_VALIDITY, {
          workspace: unverifiable,
        })
      ).toEqual({
        outcome: ClaireLookupOutcome.Miss,
        reason: ClaireMissReason.UnverifiableWorkspace,
      });
      expect(
        await lookup(world, world.readerId, WITHIN_VALIDITY, {
          schemaVersion: CLAIRE_SCHEMA_VERSION + 1,
        })
      ).toEqual({
        outcome: ClaireLookupOutcome.Miss,
        reason: ClaireMissReason.UnsupportedVersion,
      });
      const refused = await claireService.publish({
        organizationId: world.organizationId,
        userId: world.authorId,
        artifact: artifact({ workspace: unverifiable }),
        now: PUBLISHED_AT,
      });
      expect(refused).toEqual({
        ok: false,
        error: ClairePublishRejectedCode.UnverifiableWorkspace,
      });
      expect(await artifactCount(world)).toBe(0);
    });

    it("refuses and removes a corrupt payload instead of serving it", async () => {
      const world = await seedWorld();
      const published = await publish(world);
      await withDb(
        (db) =>
          db.$executeRaw`UPDATE claire_artifacts SET result = '{"callers":["forged.ts"]}'::jsonb WHERE id = ${published.artifactId}::uuid`
      );

      expect(await lookup(world, world.readerId, WITHIN_VALIDITY)).toEqual({
        outcome: ClaireLookupOutcome.Refused,
        reason: ClaireMissReason.Corrupt,
      });
      expect(await artifactCount(world)).toBe(0);
    });

    it("keeps artifacts inside their organization and access scope", async () => {
      const world = await seedWorld();
      const otherOrganizationId = await organizations.create();
      const outsider = await createTestUser(otherOrganizationId);
      await publish(world, { accessScope: ClaireAccessScope.Author });

      expect(
        await lookup(
          { ...world, organizationId: otherOrganizationId },
          outsider.id,
          WITHIN_VALIDITY
        )
      ).toMatchObject({ outcome: ClaireLookupOutcome.Miss });
      expect(await lookup(world, world.readerId, WITHIN_VALIDITY)).toEqual({
        outcome: ClaireLookupOutcome.Miss,
        reason: ClaireMissReason.NotFound,
      });
      expect(
        await lookup(world, world.authorId, WITHIN_VALIDITY)
      ).toMatchObject({ outcome: ClaireLookupOutcome.Hit });
    });

    it("stops serving an artifact once its author's access is revoked", async () => {
      const world = await seedWorld();
      await publish(world);
      await withDb((db) =>
        db.user.update({
          where: { id: world.authorId },
          data: { active: false },
        })
      );

      expect(await lookup(world, world.readerId, WITHIN_VALIDITY)).toEqual({
        outcome: ClaireLookupOutcome.Refused,
        reason: ClaireMissReason.AccessRevoked,
      });
    });

    it("serves a usable artifact in the other scope when the newest one is refused", async () => {
      const world = await seedWorld();
      await claireService.publish({
        organizationId: world.organizationId,
        userId: world.readerId,
        artifact: artifact({
          authorAgentId: READER_AGENT,
          accessScope: ClaireAccessScope.Author,
        }),
        now: new Date(PUBLISHED_AT.getTime() - 1000),
      });
      await publish(world);
      await withDb((db) =>
        db.user.update({
          where: { id: world.authorId },
          data: { active: false },
        })
      );

      expect(
        await lookup(world, world.readerId, WITHIN_VALIDITY)
      ).toMatchObject({
        outcome: ClaireLookupOutcome.Hit,
        artifact: { accessScope: ClaireAccessScope.Author },
      });
    });

    it("lets exactly one of two concurrent publishes of the same reasoning win", async () => {
      const world = await seedWorld();

      const results = await Promise.all([
        claireService.publish({
          organizationId: world.organizationId,
          userId: world.authorId,
          artifact: artifact({ result: { callers: ["first.ts"] } }),
          now: PUBLISHED_AT,
        }),
        claireService.publish({
          organizationId: world.organizationId,
          userId: world.readerId,
          artifact: artifact({
            authorAgentId: READER_AGENT,
            result: { callers: ["second.ts"] },
          }),
          now: PUBLISHED_AT,
        }),
      ]);

      const created = results.map(
        (result) => result.ok && result.value.created
      );
      expect(created.filter(Boolean)).toHaveLength(1);
      expect(await artifactCount(world)).toBe(1);
      const republished = await claireService.publish({
        organizationId: world.organizationId,
        userId: world.authorId,
        artifact: artifact(),
        now: AFTER_VALIDITY,
      });
      expect(republished).toMatchObject({ ok: true, value: { created: true } });
      expect(await artifactCount(world)).toBe(1);
    });

    it("announces a new asset to relevant live sessions only", async () => {
      const world = await seedWorld();

      const published = await publish(world);

      expect(published.announcement?.deliveries).toBe(1);
      const readerInbox = await sessionMeshService.inbox({
        organizationId: world.organizationId,
        userId: world.readerId,
        agentId: READER_AGENT,
      });
      expect(readerInbox).toHaveLength(1);
      expect(readerInbox[0]?.message.context).toMatchObject({
        claire: { artifactId: published.artifactId },
      });
      expect(
        await sessionMeshService.inbox({
          organizationId: world.organizationId,
          userId: world.readerId,
          agentId: BYSTANDER_AGENT,
        })
      ).toEqual([]);
    });

    it("finishes an interrupted announcement when the publish is retried", async () => {
      const world = await seedWorld();
      vi.spyOn(sessionMeshService, "publish").mockRejectedValueOnce(
        new Error("transient mesh failure")
      );

      const first = await publish(world);
      const retried = await publish(world);

      expect(first.announcement).toBeNull();
      expect(retried).toMatchObject({
        artifactId: first.artifactId,
        created: false,
        announcement: { deliveries: 1 },
      });
      expect(
        await sessionMeshService.inbox({
          organizationId: world.organizationId,
          userId: world.readerId,
          agentId: READER_AGENT,
        })
      ).toHaveLength(1);
      expect((await publish(world)).announcement).toBeNull();
    });

    it("keeps paths and symbols together inside one mesh message budget", async () => {
      const world = await seedWorld();
      const directories = Array.from({ length: 70 }, (_, index) =>
        `src/generated/${String(index).padStart(3, "0")}/`.padEnd(1000, "d")
      );
      const evidence = Array.from({ length: 200 }, (_, index) => ({
        path: "src/auth/guard.ts",
        symbol: `symbol${index}`.padEnd(500, "s"),
      }));

      const published = await publish(world, {
        workspace: { ...WORKSPACE, directories },
        evidence,
      });

      expect(published.announcement).not.toBeNull();
    });

    it("redacts secrets before storing or serving a payload", async () => {
      const world = await seedWorld();
      await publish(world, {
        result: { ...RESULT, password: "hunter2", note: `key ${LEAKED_KEY}` },
        evidence: [{ path: "src/auth/guard.ts", note: `uses ${LEAKED_KEY}` }],
        summary: `caller map, key ${LEAKED_KEY}`,
      });

      const response = await lookup(world, world.readerId, WITHIN_VALIDITY);

      expect(response.outcome).toBe(ClaireLookupOutcome.Hit);
      const served = JSON.stringify(response);
      expect(served).not.toContain(LEAKED_KEY);
      expect(served).not.toContain("hunter2");
      expect(response).toMatchObject({ artifact: { result: RESULT } });
    });

    it("announces every target when they exceed one mesh message", async () => {
      const world = await seedWorld();
      const directories = Array.from(
        { length: 200 },
        (_, index) => `src/generated/dir-${index}`
      );

      const published = await publish(world, {
        workspace: { ...WORKSPACE, directories },
      });

      expect(published.announcement?.deliveries).toBe(1);
      const readerInbox = await sessionMeshService.inbox({
        organizationId: world.organizationId,
        userId: world.readerId,
        agentId: READER_AGENT,
      });
      expect(readerInbox).toHaveLength(1);
      expect(readerInbox[0]?.message.paths).toEqual(["src/auth/guard.ts"]);
      const insights = await readClaireInsights(
        world.organizationId,
        new Date(PUBLISHED_AT.getTime() - 60_000),
        new Date()
      );
      expect(insights.coordination.announcements).toBe(1);
    });

    it("counts only announcements of published artifacts as coordination", async () => {
      const world = await seedWorld();
      const forged = await sessionMeshService.publish({
        organizationId: world.organizationId,
        userId: world.authorId,
        message: sessionMeshPublishValidator.parse({
          idempotencyKey: "claire:not-an-artifact",
          authorAgentId: AUTHOR_AGENT,
          kind: "discovery",
          workspace: {
            repository: REPOSITORY,
            revision: "rev-1",
            paths: ["src/auth/guard.ts"],
          },
          lineage: {},
          summary: "not a Claire announcement",
        }),
      });
      expect(forged.ok).toBe(true);

      const insights = await readClaireInsights(
        world.organizationId,
        new Date(PUBLISHED_AT.getTime() - 60_000),
        new Date()
      );

      expect(insights.coordination.announcements).toBe(0);
    });

    it("sweeps expired artifacts after their grace period and events after retention", async () => {
      const world = await seedWorld();
      await publish(world);
      await lookup(world, world.readerId, WITHIN_VALIDITY);

      await claireRetentionService.sweep(
        new Date(PUBLISHED_AT.getTime() + HOUR_MS)
      );
      expect(await artifactCount(world)).toBe(1);

      await claireRetentionService.sweep(
        new Date(AFTER_VALIDITY.getTime() + HOUR_MS)
      );
      expect(await artifactCount(world)).toBe(0);
      expect(await eventCount(world)).toBe(2);

      await claireRetentionService.sweep(new Date(Date.now() + 91 * DAY_MS));
      expect(await eventCount(world)).toBe(0);
    });

    it("removes a deleted author's artifacts and keeps their ledger rows anonymous", async () => {
      const world = await seedWorld();
      await publish(world);

      await withDb((db) => db.user.delete({ where: { id: world.authorId } }));

      expect(await artifactCount(world)).toBe(0);
      const events = await withDb((db) =>
        db.claireEvent.findMany({
          where: { organizationId: world.organizationId },
          select: { userId: true },
        })
      );
      expect(events).toEqual([{ userId: null }]);
    });

    it("does not announce an author-scoped asset", async () => {
      const world = await seedWorld();

      const published = await publish(world, {
        accessScope: ClaireAccessScope.Author,
      });

      expect(published.announcement).toBeNull();
      expect(
        await sessionMeshService.inbox({
          organizationId: world.organizationId,
          userId: world.readerId,
          agentId: READER_AGENT,
        })
      ).toEqual([]);
    });
  }
);

function artifact(overrides: Record<string, unknown> = {}) {
  return clairePublishValidator.parse({
    schemaVersion: CLAIRE_SCHEMA_VERSION,
    authorAgentId: AUTHOR_AGENT,
    analysis: { type: "caller_map", version: 1 },
    workspace: WORKSPACE,
    sources: SOURCES,
    result: RESULT,
    evidence: [{ path: "src/auth/guard.ts", startLine: 10, symbol: "guard" }],
    summary: "caller map for guard",
    authoringCost: {
      model: "claude-sonnet-4-5",
      modelCalls: 3,
      inputTokens: 12_000,
      outputTokens: 800,
      durationMs: 45_000,
    },
    ...overrides,
  });
}

async function publish(world: World, overrides: Record<string, unknown> = {}) {
  const result = await claireService.publish({
    organizationId: world.organizationId,
    userId: world.authorId,
    artifact: artifact(overrides),
    now: PUBLISHED_AT,
  });
  if (!result.ok) {
    throw new Error("ISS-11142 fixture publish was refused");
  }
  return result.value;
}

function lookup(
  world: World,
  userId: string,
  now: Date,
  overrides: Record<string, unknown> = {}
) {
  return claireService.lookup({
    organizationId: world.organizationId,
    userId,
    now,
    query: claireLookupValidator.parse({
      schemaVersion: CLAIRE_SCHEMA_VERSION,
      agentId: READER_AGENT,
      analysis: { type: "caller_map", version: 1 },
      workspace: WORKSPACE,
      sources: SOURCES,
      ...overrides,
    }),
  });
}

function artifactCount(world: World) {
  return withDb((db) =>
    db.claireArtifact.count({ where: { organizationId: world.organizationId } })
  );
}

function eventCount(world: World) {
  return withDb((db) =>
    db.claireEvent.count({ where: { organizationId: world.organizationId } })
  );
}

async function seedWorld(): Promise<World> {
  const organizationId = await organizations.create();
  const author = await createTestUser(organizationId);
  const reader = await createTestUser(organizationId);
  const world = { organizationId, authorId: author.id, readerId: reader.id };
  await register(world, author.id, AUTHOR_AGENT, REPOSITORY, ["src/x.ts"]);
  await register(world, reader.id, READER_AGENT, REPOSITORY, [
    "src/auth/guard.ts",
  ]);
  await register(world, reader.id, BYSTANDER_AGENT, OTHER_REPOSITORY, [
    "src/auth/guard.ts",
  ]);
  await register(world, reader.id, UNRELATED_AGENT, REPOSITORY, [
    "src/billing/invoice.ts",
  ]);
  return world;
}

async function register(
  world: World,
  userId: string,
  agentId: string,
  repository: string,
  paths: string[]
) {
  const result = await sessionMeshService.upsertPresence({
    organizationId: world.organizationId,
    userId,
    presence: sessionMeshPresenceValidator.parse({
      agentId,
      harness: "claude",
      workspace: { repository, revision: "rev-1", paths },
    }),
  });
  if (!result.ok) {
    throw new Error("Failed to seed the ISS-11142 mesh presence");
  }
}
