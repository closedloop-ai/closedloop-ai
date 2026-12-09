import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
import { CURRENT_DATA_REVISION_POLICY_PAIR } from "@repo/api/src/types/data-revision-policy-pairs";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { describe, expect, it } from "vitest";
import {
  createTestOrganization,
  createTestUser,
  joinAmbientTransactionForSessionSyncWrites,
} from "@/__tests__/utils/db-helpers";
import { agentSessionsService } from "@/app/agent-sessions/service";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  parseDesktopAgentSessionsPayload,
} from "@/lib/desktop-agent-sessions-schema";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const BASE = CURRENT_DATA_REVISION_POLICY_PAIR.base;
const ATTRIBUTION = CURRENT_DATA_REVISION_POLICY_PAIR.attribution;
const OLDER_GENERATION = BASE - 1;

const EXTERNAL_SESSION_ID = "iss13319-policy-flip";
const SYNC_BASE_MS = Date.parse("2026-10-29T05:00:00.000Z");

type Ctx = { organizationId: string; userId: string; computeTargetId: string };

type Send = {
  revision: number;
  eventIds: string[];
  minute: number;
  chunk?: { index: number; total: number };
};

async function setUp(): Promise<Ctx> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const target = await withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId,
        userId: user.id,
        machineName: "iss13319-policy-flip",
        platform: "darwin",
      },
      select: { id: true },
    })
  );
  return { organizationId, userId: user.id, computeTargetId: target.id };
}

function sessionPayload(send: Send) {
  const at = new Date(SYNC_BASE_MS + send.minute * 60_000).toISOString();
  return {
    externalSessionId: EXTERNAL_SESSION_ID,
    name: "Policy flip session",
    status: "completed",
    harness: "claude",
    cwd: "/tmp/wt",
    model: "claude-opus-4",
    startedAt: "2026-10-29T04:00:00.000Z",
    updatedAt: at,
    metadata: {},
    agents: [],
    events: send.eventIds.map((externalEventId) => ({
      externalEventId,
      eventType: "ToolUse",
      toolName: "Read",
      createdAt: "2026-10-29T04:30:00.000Z",
    })),
    tokenUsageByModel: [],
    dataRevision: send.revision,
    ...(send.chunk ? { chunk: send.chunk } : {}),
  };
}

async function ingest(ctx: Ctx, send: Send): Promise<boolean> {
  const parsed = parseDesktopAgentSessionsPayload({
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: crypto.randomUUID(),
    syncMode: AgentSessionSyncMode.Backfill,
    sessionCount: 1,
    wantsAcceptedSessionIds: true,
    sessions: [sessionPayload(send)],
  });
  if (!parsed.ok) {
    throw new Error(`payload failed the ingress contract: ${parsed.reason}`);
  }
  const { persistedSessionIds } = await agentSessionsService.upsertSessions(
    ctx,
    parsed.payload
  );
  return persistedSessionIds.includes(EXTERNAL_SESSION_ID);
}

async function readStored(
  ctx: Ctx
): Promise<{ dataRevision: number | null; eventIds: string[] }> {
  return await withDb(async (db) => {
    const detail = await db.sessionDetail.findUniqueOrThrow({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId: ctx.computeTargetId,
          externalSessionId: EXTERNAL_SESSION_ID,
        },
      },
      select: { artifactId: true, dataRevision: true },
    });
    const events = await db.agentSessionEvent.findMany({
      where: { agentSessionId: detail.artifactId },
      select: { externalEventId: true },
      orderBy: { externalEventId: "asc" },
    });
    return {
      dataRevision: detail.dataRevision,
      eventIds: events.map((event) => event.externalEventId),
    };
  });
}

describeIfDb("ISS-13319: session sync across a parse-policy flip", () => {
  it("accepts the off flip's lower revision over a session synced while on", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const ctx = await setUp();
      expect(
        await ingest(ctx, {
          revision: ATTRIBUTION,
          eventIds: ["evt-a", "evt-claim"],
          minute: 0,
        })
      ).toBe(true);

      expect(
        await ingest(ctx, { revision: BASE, eventIds: ["evt-a"], minute: 1 })
      ).toBe(true);
      expect(await readStored(ctx)).toEqual({
        dataRevision: BASE,
        eventIds: ["evt-a"],
      });
    });
  });

  it("assembles a chunked off-flip resend over a session synced while on", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const ctx = await setUp();
      await ingest(ctx, {
        revision: ATTRIBUTION,
        eventIds: ["evt-a", "evt-b", "evt-claim"],
        minute: 0,
      });

      const accepted = [
        await ingest(ctx, {
          revision: BASE,
          eventIds: ["evt-a"],
          minute: 1,
          chunk: { index: 0, total: 2 },
        }),
        await ingest(ctx, {
          revision: BASE,
          eventIds: ["evt-b"],
          minute: 1,
          chunk: { index: 1, total: 2 },
        }),
      ];
      expect(accepted).toEqual([true, true]);
      expect(await readStored(ctx)).toEqual({
        dataRevision: BASE,
        eventIds: ["evt-a", "evt-b"],
      });
    });
  });

  it("round-trips off, on, off with every send accepted", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const ctx = await setUp();
      const sends: Send[] = [
        { revision: BASE, eventIds: ["evt-a"], minute: 0 },
        { revision: ATTRIBUTION, eventIds: ["evt-a", "evt-claim"], minute: 1 },
        { revision: BASE, eventIds: ["evt-a"], minute: 2 },
        { revision: ATTRIBUTION, eventIds: ["evt-a", "evt-claim"], minute: 3 },
        { revision: BASE, eventIds: ["evt-a"], minute: 4 },
      ];
      const accepted: boolean[] = [];
      for (const send of sends) {
        accepted.push(await ingest(ctx, send));
      }
      expect(accepted).toEqual(sends.map(() => true));
      expect(await readStored(ctx)).toEqual({
        dataRevision: BASE,
        eventIds: ["evt-a"],
      });
    });
  });

  it("still withholds a genuinely older copy after a flip", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const ctx = await setUp();
      await ingest(ctx, {
        revision: ATTRIBUTION,
        eventIds: ["evt-a", "evt-claim"],
        minute: 0,
      });
      await ingest(ctx, { revision: BASE, eventIds: ["evt-a"], minute: 1 });

      for (const chunk of [undefined, { index: 0, total: 2 }]) {
        expect(
          await ingest(ctx, {
            revision: OLDER_GENERATION,
            eventIds: ["evt-old"],
            minute: 2,
            chunk,
          })
        ).toBe(false);
      }
      expect(await readStored(ctx)).toEqual({
        dataRevision: BASE,
        eventIds: ["evt-a"],
      });
    });
  });
});
