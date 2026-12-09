/**
 * ISS-4578 (honest completion of ISS-4541) — DB ROUND-TRIP fidelity for the
 * chunked activity-segment sync lane.
 *
 * The desktop-only chunking tests prove the PRODUCER paginates a tiling across
 * parts; the mocked persistence tests prove the CONSUMER's replace/append
 * gating. This test closes the loop the other two structurally cannot see:
 *   producer wire shape -> real cloud ingress contract -> upsert ->
 *   Postgres -> org-scoped cloud detail read-back,
 * asserting the FULL tiling survives end-to-end, never truncated or duplicated.
 *
 * Covered:
 *   - a multi-part tiling (3 disjoint chunks) merges into the full stored tiling
 *     and reads back in full, in order;
 *   - version skew (OLD desktop): the whole tiling replicated in every chunk's
 *     base stays exactly-once after the replace-on-open + append-idempotent
 *     merge;
 *   - P1 #4: a stored tiling ABOVE the per-payload wire cap
 *     (MAX_SYNCED_ACTIVITY_SEGMENTS) is read back IN FULL;
 *   - ISS-7779: the legacy wire `activitySegmentRowsTruncated` is NOT relayed
 *     onto the read shape.
 */
import {
  AgentSessionSyncMode,
  MAX_SYNCED_ACTIVITY_SEGMENTS,
  type SyncedActivitySegmentRow,
} from "@repo/api/src/types/agent-session";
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

const EXTERNAL_SESSION_ID = "iss4578-chunked-tiling";
const DATA_REVISION = 9;
const CLASSIFIER_VERSION = 7;

async function createComputeTarget(
  organizationId: string,
  userId: string
): Promise<string> {
  const target = await withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId,
        userId,
        machineName: "iss4578-round-trip",
        platform: "darwin",
      },
      select: { id: true },
    })
  );
  return target.id;
}

function segment(
  index: number,
  version: number = CLASSIFIER_VERSION
): SyncedActivitySegmentRow {
  return {
    phase: index % 2 === 0 ? "implement" : "review",
    startMs: index * 1000,
    endMs: index * 1000 + 999,
    confidence: 0.9,
    evidenceLayers: ["structural"],
    version,
    workItemRef: null,
    subagentId: null,
  };
}

function tiling(count: number): SyncedActivitySegmentRow[] {
  return Array.from({ length: count }, (_, i) => segment(i));
}

function sessionPayload(args: {
  activitySegmentRows: SyncedActivitySegmentRow[];
  activitySegmentRowsTruncated?: boolean;
  chunk?: { index: number; total: number };
  events?: { externalEventId: string }[];
}) {
  return {
    externalSessionId: EXTERNAL_SESSION_ID,
    name: "Chunked tiling session",
    status: "completed",
    harness: "claude",
    cwd: "/tmp/wt",
    model: "claude-opus-4",
    startedAt: "2026-06-10T10:00:00.000Z",
    updatedAt: "2026-06-10T11:00:00.000Z",
    metadata: {},
    agents: [],
    events: (args.events ?? []).map(({ externalEventId }) => ({
      externalEventId,
      eventType: "ToolUse",
      toolName: "Read",
      createdAt: "2026-06-10T10:30:00.000Z",
    })),
    tokenUsageByModel: [],
    dataRevision: DATA_REVISION,
    activitySegmentRows: args.activitySegmentRows,
    ...(args.activitySegmentRowsTruncated === undefined
      ? {}
      : { activitySegmentRowsTruncated: args.activitySegmentRowsTruncated }),
    ...(args.chunk ? { chunk: args.chunk } : {}),
  };
}

async function ingestOnePayload(
  ctx: { organizationId: string; userId: string; computeTargetId: string },
  session: ReturnType<typeof sessionPayload>
): Promise<string | null> {
  const parsed = parseDesktopAgentSessionsPayload({
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "00000000-0000-4000-8000-000000000010",
    syncMode: AgentSessionSyncMode.Backfill,
    sessionCount: 1,
    sessions: [session],
  });
  if (!parsed.ok) {
    return parsed.reason;
  }
  await agentSessionsService.upsertSessions(
    {
      organizationId: ctx.organizationId,
      userId: ctx.userId,
      computeTargetId: ctx.computeTargetId,
    },
    parsed.payload
  );
  return null;
}

async function readBackTiling(ctx: {
  organizationId: string;
  computeTargetId: string;
}): Promise<{ starts: number[]; truncated: boolean; found: boolean }> {
  const { artifactId } = await withDb((db) =>
    db.sessionDetail.findUniqueOrThrow({
      where: {
        computeTargetId_externalSessionId: {
          computeTargetId: ctx.computeTargetId,
          externalSessionId: EXTERNAL_SESSION_ID,
        },
      },
      select: { artifactId: true },
    })
  );
  const detail = await agentSessionsService.findSessionDetail({
    organizationId: ctx.organizationId,
    id: artifactId,
  });
  return {
    found: detail !== null,
    starts: (detail?.activitySegmentRows ?? []).map((row) => row.startMs),
    truncated: detail?.activitySegmentRowsTruncated === true,
  };
}

describeIfDb("ISS-4578: chunked activity-segment sync DB round-trip", () => {
  it("merges a 3-part tiling into the full stored tiling and reads it back in order", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTargetId = await createComputeTarget(
        organizationId,
        user.id
      );
      const ctx = { organizationId, userId: user.id, computeTargetId };

      const full = tiling(9);
      const parts = [full.slice(0, 3), full.slice(3, 6), full.slice(6, 9)];
      for (let index = 0; index < parts.length; index++) {
        const reason = await ingestOnePayload(
          ctx,
          sessionPayload({
            activitySegmentRows: parts[index],
            chunk: { index, total: parts.length },
          })
        );
        expect(reason, `chunk ${index} failed the ingress contract`).toBeNull();
      }

      const { starts, found } = await readBackTiling(ctx);
      expect(found).toBe(true);
      expect(starts).toEqual(full.map((row) => row.startMs));
    });
  });

  it("version skew (OLD desktop): the whole tiling replicated in every chunk stays exactly-once", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTargetId = await createComputeTarget(
        organizationId,
        user.id
      );
      const ctx = { organizationId, userId: user.id, computeTargetId };

      const full = tiling(4);
      const reason0 = await ingestOnePayload(
        ctx,
        sessionPayload({
          activitySegmentRows: full,
          chunk: { index: 0, total: 2 },
        })
      );
      expect(reason0).toBeNull();
      const reason1 = await ingestOnePayload(
        ctx,
        sessionPayload({
          activitySegmentRows: full,
          chunk: { index: 1, total: 2 },
        })
      );
      expect(reason1).toBeNull();

      const { starts, found } = await readBackTiling(ctx);
      expect(found).toBe(true);
      expect(starts).toEqual(full.map((row) => row.startMs));
    });
  });

  it("P1 #4: a stored tiling ABOVE the per-payload wire cap reads back in full (read-cap alignment)", async () => {
    await joinAmbientTransactionForSessionSyncWrites(
      async () => {
        const organizationId = await createTestOrganization();
        const user = await createTestUser(organizationId);
        const computeTargetId = await createComputeTarget(
          organizationId,
          user.id
        );
        const ctx = { organizationId, userId: user.id, computeTargetId };

        const total = MAX_SYNCED_ACTIVITY_SEGMENTS + 1000;
        const full = tiling(total);
        const partA = full.slice(0, MAX_SYNCED_ACTIVITY_SEGMENTS);
        const partB = full.slice(MAX_SYNCED_ACTIVITY_SEGMENTS);
        const reasonA = await ingestOnePayload(
          ctx,
          sessionPayload({
            activitySegmentRows: partA,
            chunk: { index: 0, total: 2 },
          })
        );
        expect(reasonA).toBeNull();
        const reasonB = await ingestOnePayload(
          ctx,
          sessionPayload({
            activitySegmentRows: partB,
            chunk: { index: 1, total: 2 },
          })
        );
        expect(reasonB).toBeNull();

        const { starts, truncated, found } = await readBackTiling(ctx);
        expect(found).toBe(true);
        expect(starts.length).toBe(total);
        expect(starts[0]).toBe(0);
        expect(starts.at(-1)).toBe((total - 1) * 1000);
        expect(truncated).toBe(false);
      },
      { maxWait: 5000, timeout: 20_000 }
    );
  });

  it("whitlockk P1: a RETRIED tail chunk survives the real unique constraint and reads back the complete tiling (exactly-once)", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTargetId = await createComputeTarget(
        organizationId,
        user.id
      );
      const ctx = { organizationId, userId: user.id, computeTargetId };

      const full = tiling(6);
      const partA = full.slice(0, 3);
      const partB = full.slice(3, 6);

      const reason0 = await ingestOnePayload(
        ctx,
        sessionPayload({
          activitySegmentRows: partA,
          chunk: { index: 0, total: 2 },
        })
      );
      expect(reason0).toBeNull();
      const reason1a = await ingestOnePayload(
        ctx,
        sessionPayload({
          activitySegmentRows: partB,
          chunk: { index: 1, total: 2 },
        })
      );
      expect(reason1a).toBeNull();
      const reason1b = await ingestOnePayload(
        ctx,
        sessionPayload({
          activitySegmentRows: partB,
          chunk: { index: 1, total: 2 },
        })
      );
      expect(reason1b).toBeNull();

      const { starts, found } = await readBackTiling(ctx);
      expect(found).toBe(true);
      expect(starts).toEqual(full.map((row) => row.startMs));
    });
  });

  it("ISS-10259: the desktop's paginated order — an EVENTS chunk 0 with an explicit empty tiling, the tiling on chunks 1..2 — reads back whole", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTargetId = await createComputeTarget(
        organizationId,
        user.id
      );
      const ctx = { organizationId, userId: user.id, computeTargetId };

      const full = tiling(2);
      const reason0 = await ingestOnePayload(
        ctx,
        sessionPayload({
          activitySegmentRows: [],
          events: [{ externalEventId: "evt-0" }],
          chunk: { index: 0, total: 3 },
        })
      );
      expect(reason0).toBeNull();
      expect((await readBackTiling(ctx)).starts).toEqual([]);

      for (const [offset, slice] of full.entries()) {
        const index = offset + 1;
        const reason = await ingestOnePayload(
          ctx,
          sessionPayload({
            activitySegmentRows: [slice],
            chunk: { index, total: 3 },
          })
        );
        expect(reason, `chunk ${index} failed the ingress contract`).toBeNull();
      }

      const { starts, found } = await readBackTiling(ctx);
      expect(found).toBe(true);
      expect(starts).toEqual(full.map((slice) => slice.startMs));
    });
  });

  it("ISS-10259: a slice at a DIFFERENT classifier version than the sequence established is still refused", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTargetId = await createComputeTarget(
        organizationId,
        user.id
      );
      const ctx = { organizationId, userId: user.id, computeTargetId };

      const reason0 = await ingestOnePayload(
        ctx,
        sessionPayload({
          activitySegmentRows: [],
          events: [{ externalEventId: "evt-0" }],
          chunk: { index: 0, total: 3 },
        })
      );
      expect(reason0).toBeNull();
      const reason1 = await ingestOnePayload(
        ctx,
        sessionPayload({
          activitySegmentRows: [segment(1)],
          chunk: { index: 1, total: 3 },
        })
      );
      expect(reason1).toBeNull();
      const reason2 = await ingestOnePayload(
        ctx,
        sessionPayload({
          activitySegmentRows: [segment(2, CLASSIFIER_VERSION + 1)],
          chunk: { index: 2, total: 3 },
        })
      );
      expect(reason2).toBeNull();

      const { starts, found } = await readBackTiling(ctx);
      expect(found).toBe(true);
      expect(starts).toEqual([segment(1).startMs]);
    });
  });

  it("ISS-7779: a legacy wire activitySegmentRowsTruncated=true is NOT relayed onto the read shape", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const organizationId = await createTestOrganization();
      const user = await createTestUser(organizationId);
      const computeTargetId = await createComputeTarget(
        organizationId,
        user.id
      );
      const ctx = { organizationId, userId: user.id, computeTargetId };

      // field is not that value relayed: the tiling reads back whole and
      // unflagged no matter what the producer claimed. Both docstrings now say
      // so; this is what stops the next reader wiring one to the other.
      const full = tiling(4);
      const reason = await ingestOnePayload(
        ctx,
        sessionPayload({
          activitySegmentRows: full,
          activitySegmentRowsTruncated: true,
        })
      );
      expect(reason).toBeNull();

      const { starts, truncated, found } = await readBackTiling(ctx);
      expect(found).toBe(true);
      expect(starts).toEqual(full.map((row) => row.startMs));
      expect(truncated).toBe(false);
    });
  });
});
