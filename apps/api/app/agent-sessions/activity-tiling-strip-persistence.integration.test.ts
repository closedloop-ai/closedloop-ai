import { AgentSessionSyncMode } from "@repo/api/src/types/agent-session";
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

const EXTERNAL_SESSION_ID = "iss7265-stripped-tiling";
const CLASSIFIER_VERSION = 7;

type Ctx = {
  organizationId: string;
  userId: string;
  computeTargetId: string;
};

async function createComputeTarget(
  organizationId: string,
  userId: string
): Promise<string> {
  const target = await withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId,
        userId,
        machineName: "iss7265-round-trip",
        platform: "darwin",
      },
      select: { id: true },
    })
  );
  return target.id;
}

function tilingRow() {
  return {
    phase: "implement",
    startMs: 0,
    endMs: 999,
    confidence: 0.9,
    evidenceLayers: ["structural"],
    version: CLASSIFIER_VERSION,
    workItemRef: null,
    subagentId: null,
  };
}

function overlappingTiling() {
  return [
    { ...tilingRow(), startMs: 0, endMs: 1000 },
    { ...tilingRow(), startMs: 500, endMs: 1500 },
  ];
}

function sessionPayload(
  args: {
    activitySegmentRows?: ReturnType<typeof tilingRow>[];
    activitySegmentRowsStripped?: boolean;
    updatedAt?: string;
  } = {}
) {
  return {
    externalSessionId: EXTERNAL_SESSION_ID,
    name: "Strip round-trip session",
    status: "completed",
    harness: "claude",
    cwd: "/tmp/wt",
    model: "claude-opus-4",
    startedAt: "2026-06-10T10:00:00.000Z",
    updatedAt: args.updatedAt ?? "2026-06-10T11:00:00.000Z",
    metadata: {},
    agents: [],
    events: [],
    tokenUsageByModel: [],
    ...(args.activitySegmentRows
      ? { activitySegmentRows: args.activitySegmentRows }
      : {}),
    ...(args.activitySegmentRowsStripped === undefined
      ? {}
      : { activitySegmentRowsStripped: args.activitySegmentRowsStripped }),
  };
}

async function ingestOnePayload(
  ctx: Ctx,
  session: ReturnType<typeof sessionPayload>
): Promise<string | null> {
  const parsed = parseDesktopAgentSessionsPayload({
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "00000000-0000-4000-8000-000000007265",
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

function readBackStrip(ctx: Ctx): Promise<boolean | null> {
  return withDb((db) =>
    db.sessionDetail
      .findUniqueOrThrow({
        where: {
          computeTargetId_externalSessionId: {
            computeTargetId: ctx.computeTargetId,
            externalSessionId: EXTERNAL_SESSION_ID,
          },
        },
        select: { activitySegmentRowsStripped: true },
      })
      .then((row) => row.activitySegmentRowsStripped)
  );
}

async function newCtx(): Promise<Ctx> {
  const organizationId = await createTestOrganization();
  const user = await createTestUser(organizationId);
  const computeTargetId = await createComputeTarget(organizationId, user.id);
  return { organizationId, userId: user.id, computeTargetId };
}

describeIfDb("ISS-7265: the cloud records a stripped activity tiling", () => {
  it("persists TRUE for a payload that shipped without its tiling", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const ctx = await newCtx();

      expect(
        await ingestOnePayload(
          ctx,
          sessionPayload({ activitySegmentRowsStripped: true })
        )
      ).toBeNull();
      expect(await readBackStrip(ctx)).toBe(true);
    });
  });

  it("leaves NULL for a first payload that carried its tiling", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const ctx = await newCtx();

      expect(
        await ingestOnePayload(
          ctx,
          sessionPayload({ activitySegmentRows: [tilingRow()] })
        )
      ).toBeNull();
      expect(await readBackStrip(ctx)).toBeNull();
    });
  });

  it("does NOT clear the strip when the arriving tiling is rejected", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const ctx = await newCtx();

      await ingestOnePayload(
        ctx,
        sessionPayload({ activitySegmentRowsStripped: true })
      );
      expect(
        await ingestOnePayload(
          ctx,
          sessionPayload({ activitySegmentRows: overlappingTiling() })
        )
      ).toBeNull();
      expect(await readBackStrip(ctx)).toBe(true);
    });
  });

  it("leaves NULL for an old desktop that does not report at all", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const ctx = await newCtx();

      expect(await ingestOnePayload(ctx, sessionPayload())).toBeNull();
      expect(await readBackStrip(ctx)).toBeNull();
    });
  });

  it("does not let a later flagless payload clear a recorded strip", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const ctx = await newCtx();

      await ingestOnePayload(
        ctx,
        sessionPayload({ activitySegmentRowsStripped: true })
      );
      expect(await ingestOnePayload(ctx, sessionPayload())).toBeNull();
      expect(await readBackStrip(ctx)).toBe(true);
    });
  });

  it("does not let a STALE payload overwrite the recorded strip", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const ctx = await newCtx();

      await ingestOnePayload(
        ctx,
        sessionPayload({ activitySegmentRowsStripped: true })
      );
      expect(
        await ingestOnePayload(
          ctx,
          sessionPayload({
            activitySegmentRows: [tilingRow()],
            updatedAt: "2026-06-10T09:00:00.000Z",
          })
        )
      ).toBeNull();
      expect(await readBackStrip(ctx)).toBe(true);
    });
  });

  it("clears the strip once the tiling actually arrives", async () => {
    await joinAmbientTransactionForSessionSyncWrites(async () => {
      const ctx = await newCtx();

      await ingestOnePayload(
        ctx,
        sessionPayload({ activitySegmentRowsStripped: true })
      );
      expect(
        await ingestOnePayload(
          ctx,
          sessionPayload({ activitySegmentRows: [tilingRow()] })
        )
      ).toBeNull();
      expect(await readBackStrip(ctx)).toBe(false);
    });
  });
});
