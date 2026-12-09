import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type DesktopAgentSessionsPayload,
  DesktopAgentSessionsSyncErrorCode,
  SYNC_CONTENT_ENCODING_HEADER,
  type SyncedAgentSession,
  SyncPayloadEncoding,
} from "@repo/api/src/types/agent-session";
import { BranchActivityEvidenceCompleteness } from "@repo/api/src/types/branch-activity";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import {
  resolveSeedApiKeyDecision,
  seedApiKeys,
} from "@repo/database/scripts/seed/api-keys";
import {
  E2E_SEED_API_KEY_ENV,
  resolveSeedRunPlan,
  SeedProfileName,
} from "@repo/database/scripts/seed/profiles";
import { NextRequest } from "next/server";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { persistedGitHubRepositoryAuthority } from "@/__tests__/fixtures/repository-default-authority";
import {
  createCommittedTestOrganizationTracker,
  createTestUser,
} from "@/__tests__/utils/db-helpers";
import { BranchMaterializationRetryState } from "@/app/agent-sessions/service/artifact-links/branch-materialization-retry";
import { apiKeysService } from "@/app/api-keys/service";
import { POST as invocationsSyncPost } from "@/app/desktop/agent-sessions/invocations/sync/route";
import { POST as sessionsSyncPost } from "@/app/desktop/agent-sessions/sync/route";

const FIXTURES_DIR = resolve(
  import.meta.dirname,
  "../fixtures/desktop-contract-replay"
);
const REGEN_COMMAND =
  "CONTRACT_REPLAY_WRITE_FIXTURES=1 pnpm --filter desktop exec vitest run --config vitest.node.config.ts test/contract-replay-fixtures.test.ts";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const expectedCountsSchema = z
  .object({
    sessions: z.number().int().nonnegative(),
    tokenEvents: z.number().int().nonnegative(),
    componentUsage: z.number().int().nonnegative(),
    invocations: z.number().int().nonnegative(),
    branchActivityAtoms: z.number().int().nonnegative(),
  })
  .strict();

const manifestEntrySchema = z
  .object({
    slug: z.string().min(1),
    incident: z.string().min(1),
    file: z.string().min(1),
    kind: z.enum(["session", "chunked", "invocation-parts"]),
    parts: z.number().int().positive(),
    sizer: z.enum(["identity", "gzip"]),
    requiresRepositoryAuthority: z.boolean(),
    repositoryFullName: z.string().min(1).nullable(),
    expectedAcceptedSessionIds: z.array(z.string()),
    expected: expectedCountsSchema,
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();

type ManifestEntry = z.infer<typeof manifestEntrySchema>;

const manifestSchema = z
  .object({
    manifestVersion: z.number().int(),
    provenance: z.record(z.string(), z.unknown()),
    entries: z.array(manifestEntrySchema).nonempty(),
  })
  .strict();

const wireSessionsSchema = z.array(z.unknown()).nonempty();

const sessionFixtureSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("session"),
    sessions: wireSessionsSchema,
  }),
  z.object({
    kind: z.literal("chunked"),
    chunks: wireSessionsSchema,
  }),
]);

const invocationFixtureSchema = z.object({
  kind: z.literal("invocation-parts"),
  parts: z.array(z.unknown()).nonempty(),
});

function readFixtureText(file: string): string {
  return readFileSync(join(FIXTURES_DIR, file), "utf8");
}

function readFixtureJson(file: string): unknown {
  return JSON.parse(readFixtureText(file));
}

const manifest = manifestSchema.parse(readFixtureJson("manifest.json"));

function sessionsOf(file: string): SyncedAgentSession[] {
  const fixture = sessionFixtureSchema.parse(readFixtureJson(file));
  const sessions =
    fixture.kind === "chunked" ? fixture.chunks : fixture.sessions;
  return sessions as SyncedAgentSession[];
}

type Lane = {
  organizationId: string;
  userId: string;
  computeTargetId: string;
  apiKey: string;
};

const organizations = createCommittedTestOrganizationTracker();

const laneOrganizationIds: string[] = [];

async function createLane(): Promise<Lane> {
  const organizationId = await organizations.create();
  laneOrganizationIds.push(organizationId);
  const user = await createTestUser(organizationId);
  const created = await apiKeysService.generate(organizationId, user.id, {
    name: "iss9846 contract replay",
  });
  const computeTarget = await withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId,
        userId: user.id,
        machineName: "contract-replay-machine",
        platform: "darwin",
      },
      select: { id: true },
    })
  );
  return {
    organizationId,
    userId: user.id,
    computeTargetId: computeTarget.id,
    apiKey: created.plaintext,
  };
}

async function dropLaneApiKeys(): Promise<void> {
  const organizationIds = laneOrganizationIds.splice(0);
  if (organizationIds.length === 0) {
    return;
  }
  await withDb((db) =>
    db.apiKey.deleteMany({ where: { organizationId: { in: organizationIds } } })
  );
}

function registerRepositoryAuthority(
  organizationId: string,
  fullName: string
): Promise<unknown> {
  return withDb((db) =>
    db.publicRepository.create({
      data: {
        organizationId,
        owner: fullName.split("/")[0] ?? "org",
        name: fullName.split("/")[1] ?? "repo",
        htmlUrl: `https://github.com/${fullName}`,
        ...persistedGitHubRepositoryAuthority({
          githubRepoId: `iss9846-${organizationId}`,
          fullName,
        }),
      },
    })
  );
}

function syncRequest(
  lane: Lane,
  path: string,
  body: unknown,
  compress: boolean
): NextRequest {
  const json = JSON.stringify(body);
  const headers: Record<string, string> = {
    authorization: `Bearer ${lane.apiKey}`,
    "content-type": "application/json",
  };
  if (!compress) {
    return new NextRequest(
      `https://api.example.test${path}?computeTargetId=${lane.computeTargetId}`,
      { body: json, headers, method: "POST" }
    );
  }
  headers[SYNC_CONTENT_ENCODING_HEADER] = SyncPayloadEncoding.Gzip;
  return new NextRequest(
    `https://api.example.test${path}?computeTargetId=${lane.computeTargetId}`,
    { body: gzipSync(Buffer.from(json)), headers, method: "POST" }
  );
}

function routeContext(): { params: Promise<Record<string, string>> } {
  return { params: Promise.resolve({}) };
}

function batchFor(
  sessions: SyncedAgentSession[],
  compress: boolean
): DesktopAgentSessionsPayload {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: randomUUID(),
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: sessions.length,
    sessions,

    ...(compress ? { encoding: SyncPayloadEncoding.Gzip } : {}),

    wantsAcceptedSessionIds: true,
  };
}

type StoredCounts = z.infer<typeof expectedCountsSchema> & {
  branchDetails: number;
  branchActivityAtoms: number;
};

function storedCounts(organizationId: string): Promise<StoredCounts> {
  return withDb(async (db) => {
    const [
      sessions,
      tokenEvents,
      componentUsage,
      invocations,
      branchDetails,
      branchActivityAtoms,
    ] = await Promise.all([
      db.sessionDetail.count({
        where: { artifact: { is: { organizationId } } },
      }),
      db.agentSessionTokenEvent.count({
        where: { session: { is: { artifact: { is: { organizationId } } } } },
      }),
      db.agentComponentSessionUsage.count({
        where: { session: { is: { artifact: { is: { organizationId } } } } },
      }),
      db.agentComponentInvocation.count({
        where: {
          generation: {
            is: { session: { is: { artifact: { is: { organizationId } } } } },
          },
        },
      }),
      db.branchDetail.count({ where: { organizationId } }),

      db.branchActivityAtom.count({
        where: { organizationId, compatibilityAliasForSourceEventId: null },
      }),
    ]);
    return {
      sessions,
      tokenEvents,
      componentUsage,
      invocations,
      branchDetails,
      branchActivityAtoms,
    };
  });
}

function partialAtomCount(organizationId: string): Promise<number> {
  return withDb((db) =>
    db.branchActivityAtom.count({
      where: {
        organizationId,
        compatibilityAliasForSourceEventId: null,
        completeness: BranchActivityEvidenceCompleteness.Partial,
      },
    })
  );
}

function deadLetterCounts(organizationId: string): Promise<{
  deadLetters: number;
  pendingRetries: number;
  quarantines: number;
}> {
  return withDb(async (db) => {
    const [deadLetters, pendingRetries, quarantines] = await Promise.all([
      db.branchMaterializationRetry.count({
        where: {
          organizationId,
          state: BranchMaterializationRetryState.DeadLetter,
        },
      }),
      db.branchMaterializationRetry.count({
        where: {
          organizationId,
          state: { not: BranchMaterializationRetryState.DeadLetter },
        },
      }),
      db.monitoredSessionActivityQuarantine.count({
        where: { organizationId },
      }),
    ]);
    return { deadLetters, pendingRetries, quarantines };
  });
}

function acceptedBody(entry: ManifestEntry) {
  return {
    success: true,
    data: {
      synced: true,
      acceptedSessionIds: entry.expectedAcceptedSessionIds,
    },
  };
}

function branchFor(organizationId: string, repositoryFullName: string | null) {
  return withDb((db) =>
    db.branchDetail.findFirst({
      where: { organizationId, repositoryFullName: repositoryFullName ?? "" },
      select: { artifactId: true, branchName: true, repositoryId: true },
    })
  );
}

function entryFor(slug: string): ManifestEntry {
  const entry = manifest.entries.find((candidate) => candidate.slug === slug);
  if (!entry) {
    throw new Error(
      `no manifest entry named ${slug}; the fixture set changed without this suite. Regenerate: ${REGEN_COMMAND}`
    );
  }
  return entry;
}

async function replaySessionFixture(
  lane: Lane,
  entry: ManifestEntry
): Promise<{ statuses: number[]; bodies: unknown[] }> {
  const statuses: number[] = [];
  const bodies: unknown[] = [];

  const compress = entry.sizer === "gzip";
  for (const session of sessionsOf(entry.file)) {
    const response = await sessionsSyncPost(
      syncRequest(
        lane,
        "/desktop/agent-sessions/sync",
        batchFor([session], compress),
        compress
      ),
      routeContext()
    );
    statuses.push(response.status);
    bodies.push(await response.json());
  }
  return { statuses, bodies };
}

describeIfDb(
  "ISS-9846 desktop→cloud contract replay (recorded payloads)",
  () => {
    afterEach(async () => {
      await dropLaneApiKeys();
      await organizations.cleanup();
    });

    it("lists exactly the seven recorded incident fixtures in its manifest", () => {
      expect(manifest.manifestVersion).toBe(1);
      expect(manifest.entries.map((entry) => entry.slug).sort()).toEqual([
        "iss-8051-token-events-over-historical-cap",
        "iss-8069-oversized-index-key",
        "iss-8267-partial-unique-arbiter",
        "iss-8271-sentinel-data-revision",
        "iss-8271-sentinel-maintenance-stale",
        "iss-8780-internal-branch-target",
        "iss-9860-monitored-activity-pages",
      ]);
    });

    it("holds every fixture to the digest the desktop builder recorded", () => {
      for (const entry of manifest.entries) {
        const digest = createHash("sha256")
          .update(readFixtureText(entry.file))
          .digest("hex");
        expect(`${entry.file}:${digest}`).toBe(`${entry.file}:${entry.sha256}`);
      }
    });

    it("authenticates the replay with a real sk_live_ key, not a mock", async () => {
      const lane = await createLane();

      expect(lane.apiKey.startsWith("sk_live_")).toBe(true);
      const stored = await withDb((db) =>
        db.apiKey.findFirst({
          where: { organizationId: lane.organizationId },
          select: { keyHash: true, keyPrefix: true },
        })
      );
      expect(stored?.keyPrefix).toBe("sk_live_");
      expect(stored?.keyHash).toBe(
        createHash("sha256").update(lane.apiKey, "utf8").digest("hex")
      );

      const entry = entryFor("iss-8271-sentinel-maintenance-stale");
      const accepted = await replaySessionFixture(lane, entry);
      expect(accepted.statuses).toEqual([200]);

      const tampered: Lane = { ...lane, apiKey: `${lane.apiKey}x` };
      const refused = await replaySessionFixture(tampered, entry);
      expect(refused.statuses).toEqual([401]);
    });

    it("authenticates both routes with a key minted by the E2E seed itself", async () => {
      const lane = await createLane();

      const generated = await apiKeysService.generate(
        lane.organizationId,
        lane.userId,
        { name: "iss9846 seed key shape" }
      );
      const seedEnv: NodeJS.ProcessEnv = {
        ...process.env,
        [E2E_SEED_API_KEY_ENV]: generated.plaintext,

        DATABASE_URL: "postgresql://postgres@localhost:5432/app",
      };
      expect(resolveSeedApiKeyDecision(seedEnv)).toEqual({
        mint: true,
        plaintext: generated.plaintext,
      });

      await withDb((db) =>
        seedApiKeys(
          db,
          { organizationId: lane.organizationId, userId: lane.userId },
          { ...resolveSeedRunPlan(), profile: SeedProfileName.E2e },
          seedEnv
        )
      );

      const seeded = await withDb((db) =>
        db.apiKey.findUnique({
          where: {
            keyHash: createHash("sha256")
              .update(generated.plaintext, "utf8")
              .digest("hex"),
          },
          select: { name: true, organizationId: true, expiresAt: true },
        })
      );
      expect(seeded).toEqual({
        name: "E2E seed key",
        organizationId: lane.organizationId,
        expiresAt: null,
      });

      const seededLane: Lane = { ...lane, apiKey: generated.plaintext };
      const sessionEntry = entryFor("iss-8271-sentinel-maintenance-stale");
      const [seedSession] = sessionsOf(sessionEntry.file);
      if (!seedSession) {
        throw new Error("session fixture carried no session to anchor against");
      }
      const anchored: SyncedAgentSession = {
        ...seedSession,

        externalSessionId: "contract-replay-iss8267",
      };
      const sessionResponse = await sessionsSyncPost(
        syncRequest(
          seededLane,
          "/desktop/agent-sessions/sync",
          batchFor([anchored], false),
          false
        ),
        routeContext()
      );
      expect(sessionResponse.status).toBe(200);

      const invocationEntry = entryFor("iss-8267-partial-unique-arbiter");
      const invocationFixture = invocationFixtureSchema.parse(
        readFixtureJson(invocationEntry.file)
      );
      const [firstPart] = invocationFixture.parts;
      if (!firstPart) {
        throw new Error("invocation fixture carried no part");
      }
      const invocationResponse = await invocationsSyncPost(
        syncRequest(
          seededLane,
          "/desktop/agent-sessions/invocations/sync",
          {
            protocolVersion: (firstPart as { protocolVersion: number })
              .protocolVersion,
            parts: [firstPart],
          },
          false
        ),
        routeContext()
      );
      expect(invocationResponse.status).toBe(200);

      const withoutSecret: NodeJS.ProcessEnv = { ...seedEnv };
      Reflect.deleteProperty(withoutSecret, E2E_SEED_API_KEY_ENV);
      expect(resolveSeedApiKeyDecision(withoutSecret)).toEqual({
        mint: false,
        reason: "no-secret",
      });
    });

    it.each([
      "iss-8271-sentinel-data-revision",
      "iss-8271-sentinel-maintenance-stale",
      "iss-8069-oversized-index-key",
    ])(
      "accepts the %s payload and stores exactly what it carries",
      async (slug) => {
        const entry = entryFor(slug);
        const lane = await createLane();
        const { statuses, bodies } = await replaySessionFixture(lane, entry);

        expect(statuses).toEqual(
          Array.from({ length: entry.parts }, () => 200)
        );

        expect(bodies).toEqual(
          Array.from({ length: entry.parts }, () => acceptedBody(entry))
        );
        const counts = await storedCounts(lane.organizationId);
        expect(counts).toMatchObject(entry.expected);
        expect(await deadLetterCounts(lane.organizationId)).toEqual({
          deadLetters: 0,
          pendingRetries: 0,
          quarantines: 0,
        });
      }
    );

    it("accepts a session carrying more token events than the removed cap allowed", async () => {
      const entry = entryFor("iss-8051-token-events-over-historical-cap");

      expect(entry.expected.tokenEvents).toBeGreaterThan(10_000);
      const lane = await createLane();
      const { statuses, bodies } = await replaySessionFixture(lane, entry);
      expect(statuses).toEqual([200]);
      expect(bodies).toEqual([acceptedBody(entry)]);

      const counts = await storedCounts(lane.organizationId);

      expect(counts.tokenEvents).toBe(entry.expected.tokenEvents);
      expect(counts.sessions).toBe(entry.expected.sessions);
      expect(await deadLetterCounts(lane.organizationId)).toEqual({
        deadLetters: 0,
        pendingRetries: 0,
        quarantines: 0,
      });
    });

    it("materializes the internal branch target for a registered repository", async () => {
      const entry = entryFor("iss-8780-internal-branch-target");
      expect(entry.requiresRepositoryAuthority).toBe(true);
      const repositoryFullName = entry.repositoryFullName;
      expect(repositoryFullName).not.toBeNull();

      const lane = await createLane();
      await registerRepositoryAuthority(
        lane.organizationId,
        repositoryFullName as string
      );

      const { statuses } = await replaySessionFixture(lane, entry);
      expect(statuses).toEqual([200]);

      const branch = await branchFor(lane.organizationId, repositoryFullName);
      expect(branch?.branchName).toBe("feat/contract-replay-iss8780");

      const counts = await storedCounts(lane.organizationId);
      expect(counts.sessions).toBe(entry.expected.sessions);
      expect(counts.branchDetails).toBe(1);

      expect(counts.branchActivityAtoms).toBe(1);

      expect(await deadLetterCounts(lane.organizationId)).toEqual({
        deadLetters: 0,
        pendingRetries: 1,
        quarantines: 0,
      });
    });

    it("does not reach that path at all without a registered repository", async () => {
      const entry = entryFor("iss-8780-internal-branch-target");
      const lane = await createLane();
      const { statuses } = await replaySessionFixture(lane, entry);
      expect(statuses).toEqual([200]);

      const counts = await storedCounts(lane.organizationId);
      expect(counts.sessions).toBe(entry.expected.sessions);
      expect(counts.branchDetails).toBe(0);
      expect(counts.branchActivityAtoms).toBe(0);
      expect(
        await branchFor(lane.organizationId, entry.repositoryFullName)
      ).toBeNull();
    });

    it("persists every monitored event of a paged carrier as a canonical atom, none re-stamped Partial", async () => {
      // ISS-9860. The recorded payload is THREE parts: one page of the
      // session's refs (ISS-14597), then the 1,260 distinct events paged at
      // 1,000 per request, each part carrying the refs of the targets it names. The removed caps would

      const entry = entryFor("iss-9860-monitored-activity-pages");
      expect(entry.kind).toBe("chunked");
      expect(entry.parts).toBe(3);
      expect(entry.requiresRepositoryAuthority).toBe(true);
      expect(entry.expected.branchActivityAtoms).toBeGreaterThan(1000);
      const repositoryFullName = entry.repositoryFullName;
      expect(repositoryFullName).not.toBeNull();

      const lane = await createLane();
      await registerRepositoryAuthority(
        lane.organizationId,
        repositoryFullName as string
      );

      const { statuses } = await replaySessionFixture(lane, entry);
      expect(statuses).toEqual([200, 200, 200]);

      const counts = await storedCounts(lane.organizationId);
      expect(counts.sessions).toBe(entry.expected.sessions);
      expect(counts.branchDetails).toBe(2);
      expect(counts.branchActivityAtoms).toBe(
        entry.expected.branchActivityAtoms
      );
      expect(await partialAtomCount(lane.organizationId)).toBe(0);

      expect(await deadLetterCounts(lane.organizationId)).toEqual({
        deadLetters: 0,
        pendingRetries: 1,
        quarantines: 0,
      });
    });

    it("ingests the recorded invocation generation through its own route", async () => {
      const entry = entryFor("iss-8267-partial-unique-arbiter");
      const fixture = invocationFixtureSchema.parse(
        readFixtureJson(entry.file)
      );
      const lane = await createLane();

      const sessionEntry = entryFor("iss-8271-sentinel-maintenance-stale");
      const [seedSession] = sessionsOf(sessionEntry.file);
      if (!seedSession) {
        throw new Error("session fixture carried no session to anchor against");
      }
      const anchored: SyncedAgentSession = {
        ...seedSession,
        externalSessionId: "contract-replay-iss8267",
      };
      const seeded = await sessionsSyncPost(
        syncRequest(
          lane,
          "/desktop/agent-sessions/sync",
          batchFor([anchored], false),
          false
        ),
        routeContext()
      );
      expect(seeded.status).toBe(200);

      for (const part of fixture.parts) {
        const response = await invocationsSyncPost(
          syncRequest(
            lane,
            "/desktop/agent-sessions/invocations/sync",

            {
              protocolVersion: (part as { protocolVersion: number })
                .protocolVersion,
              parts: [part],
            },
            false
          ),
          routeContext()
        );

        expect(response.status).toBe(200);
      }

      const counts = await storedCounts(lane.organizationId);
      expect(counts.invocations).toBe(entry.expected.invocations);
      expect(await deadLetterCounts(lane.organizationId)).toEqual({
        deadLetters: 0,
        pendingRetries: 0,
        quarantines: 0,
      });
    });

    it("names the failing field path when it does reject a payload", async () => {
      const lane = await createLane();
      const entry = entryFor("iss-8271-sentinel-maintenance-stale");
      const [session] = sessionsOf(entry.file);
      if (!session) {
        throw new Error("session fixture carried no session");
      }

      const response = await sessionsSyncPost(
        syncRequest(
          lane,
          "/desktop/agent-sessions/sync",
          batchFor([{ ...session, startedAt: "not-a-timestamp" }], false),
          false
        ),
        routeContext()
      );
      expect(response.status).toBe(400);
      const body = (await response.json()) as {
        code?: string;
        details?: { reason?: string };
      };
      expect(body.code).toBe(
        DesktopAgentSessionsSyncErrorCode.ValidationFailed
      );

      expect(body.details?.reason ?? "").toContain("sessions[0].startedAt");

      const counts = await storedCounts(lane.organizationId);
      expect(counts.sessions).toBe(0);
    });

    it("keeps the gzip replay path honest about what it sent", () => {
      const entry = entryFor("iss-8051-token-events-over-historical-cap");
      expect(entry.sizer).toBe("gzip");

      const [gzipSession] = sessionsOf(
        entryFor("iss-8271-sentinel-maintenance-stale").file
      );
      if (!gzipSession) {
        throw new Error("session fixture carried no session");
      }
      expect(batchFor([gzipSession], true).encoding).toBe(
        SyncPayloadEncoding.Gzip
      );
      expect(batchFor([gzipSession], false)).not.toHaveProperty("encoding");

      const payload = { hello: "contract replay" };
      const request = syncRequest(
        {
          organizationId: "org",
          userId: "user",
          computeTargetId: "target",
          apiKey: "sk_live_probe",
        },
        "/desktop/agent-sessions/sync",
        payload,
        true
      );
      expect(request.headers.get(SYNC_CONTENT_ENCODING_HEADER)).toBe(
        SyncPayloadEncoding.Gzip
      );
      return request.arrayBuffer().then((body) => {
        expect(
          JSON.parse(gunzipSync(Buffer.from(body)).toString("utf8"))
        ).toEqual(payload);
      });
    });
  }
);

/**
 * ISS-8049 — THE DOCUMENTED GAP, recorded rather than forced.
 *
 * That incident is a CloudRelay transport failure: the payload never reaches a
 * Next.js route handler, so no fixture replayed through `POST` can reproduce it.
 * Covering it needs a relay in the loop, which is PRD-707 D2's live harness
 * (ISS-9166) and its relay stretch item, not this layer. Adding a fifth fixture
 * here that merely exercised the route would be coverage theatre: it would go
 * green whether or not the relay defect existed.
 */
