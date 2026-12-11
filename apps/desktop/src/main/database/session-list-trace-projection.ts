import { randomUUID } from "node:crypto";
import {
  REPOSITORY_FULL_NAME_MAX_LENGTH,
  SessionPrRelationType,
  SYNCED_PR_URL_MAX_LENGTH,
  syncedBranchLifecycleEventSchema,
} from "@repo/api/src/types/session-artifact-link";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { AUTONOMY_FORMULA_VERSION } from "@repo/lib/session-trace/autonomy";
import { z } from "zod";
import type { SyncedAgentSession } from "../agent-sync/agent-session-sync-contract.js";
import type { DesktopPrisma, DesktopPrismaReader } from "./prisma-client.js";
import { selectRowsByIds } from "./session-detail-mappers.js";

const SESSION_LIST_TRACE_ALGORITHM_VERSION = 5;
export const SESSION_LIST_TRACE_PROJECTION_REVISION =
  SESSION_LIST_TRACE_ALGORITHM_VERSION * 1000 + AUTONOMY_FORMULA_VERSION;

const BUILD_CLAIM_REVISION = -1;

const diffStatsSchema = z.object({
  filesChanged: z.number(),
  linesAdded: z.number(),
  linesRemoved: z.number(),
  source: z.string(),
});
const sessionPrSchema = z.object({
  num: z.union([z.number(), z.string()]),
  status: z.string(),
  title: z.string(),
});
const markerSchema = z.object({
  illustrative: z.boolean().optional(),
  kind: z.enum(["commit", "pr", "fail", "frust", "prompt"]),
  label: z.string(),
  t: z.string(),
  tl: z.number(),
  x: z.number(),
});
const activityBucketSchema = z.object({
  binEndMs: z.number().optional(),
  binStartMs: z.number().optional(),
  byModel: z.record(
    z.string(),
    z.object({ cCache: z.number(), cIn: z.number(), cOut: z.number() })
  ),
  cCache: z.number(),
  cIn: z.number(),
  cOut: z.number(),
  key: z.string().optional(),
  label: z.string(),
  tl0: z.number().nullable(),
  toolStart: z.number(),
  total: z.number(),
});
const sessionPrRefSchema = z.object({
  branchLifecycleEvents: z.array(syncedBranchLifecycleEventSchema).optional(),
  prNumber: z.number(),
  prUrl: z.string().min(1).max(SYNCED_PR_URL_MAX_LENGTH).optional(),
  relationType: z.enum([
    SessionPrRelationType.Created,
    SessionPrRelationType.Referenced,
    SessionPrRelationType.Reviewed,
  ]),
  repositoryFullName: z.string().min(1).max(REPOSITORY_FULL_NAME_MAX_LENGTH),
});
const fieldsSchema = z.object({
  activeAgent: z.string().nullable().optional(),
  activityBuckets: z.array(activityBucketSchema).nullable().optional(),
  autonomy: z.number().nullable().optional(),
  branch: z.string().nullable().optional(),
  branchDiffStats: diffStatsSchema.nullable().optional(),
  filesChanged: z.number().nullable().optional(),
  gitDiffStats: diffStatsSchema.nullable().optional(),
  linesAdded: z.number().nullable().optional(),
  linesRemoved: z.number().nullable().optional(),
  markers: z.array(markerSchema).nullable().optional(),
  phaseIterations: z.record(z.string(), z.number()).nullable().optional(),
  phaseLoopbacks: z
    .array(
      z.object({
        depth: z.number(),
        from: z.string(),
        label: z.string(),
        to: z.string(),
      })
    )
    .nullable()
    .optional(),
  phases: z
    .array(
      z.object({
        cCache: z.number(),
        cIn: z.number(),
        cOut: z.number(),
        cost: z.string(),
        dur: z.string(),
        key: z.string(),
        label: z.string(),
      })
    )
    .nullable()
    .optional(),
  prRefs: z.array(sessionPrRefSchema).optional(),
  prs: z.array(sessionPrSchema).nullable().optional(),
  span: z
    .object({
      endMs: z.number().optional(),
      first: z.string(),
      last: z.string(),
      startMs: z.number().optional(),
    })
    .nullable()
    .optional(),
  steeringEpisodes: z.number().nullable().optional(),
  throttles: z
    .array(
      z.object({
        durMin: z.number(),
        t0: z.string(),
        t1: z.string(),
        tl: z.number(),
        x0: z.number(),
      })
    )
    .nullable()
    .optional(),
  turns: z.number().nullable().optional(),
  waitingUser: z.string().nullable().optional(),
  wallClock: z.string().nullable().optional(),
});

const storedProjectionSchema = z.object({
  agentCount: z.number().int().nonnegative(),
  errorCount: z.number().int().nonnegative(),
  fields: fieldsSchema,
  lastActivityAt: z.string().nullable(),
  toolUseCount: z.number().int().nonnegative(),
});

export type SessionListTraceProjection = {
  agentCount: number;
  errorCount: number;
  fields: Pick<
    SyncedAgentSession,
    | "activeAgent"
    | "activityBuckets"
    | "autonomy"
    | "branch"
    | "branchDiffStats"
    | "filesChanged"
    | "gitDiffStats"
    | "linesAdded"
    | "linesRemoved"
    | "markers"
    | "phaseIterations"
    | "phaseLoopbacks"
    | "phases"
    | "prRefs"
    | "prs"
    | "span"
    | "steeringEpisodes"
    | "throttles"
    | "turns"
    | "waitingUser"
    | "wallClock"
  >;
  lastActivityAt: SyncedAgentSession["lastActivityAt"];
  toolUseCount: number;
};

type StoredProjectionRow = {
  session_id: string;
  revision: number;
  payload: string | null;
};

type BuildProjection = (
  reader: DesktopPrismaReader,
  sessionId: string
) => Promise<SessionListTraceProjection | null>;

export async function readSessionListTraceProjections(
  reader: DesktopPrismaReader,
  ids: string[]
): Promise<Map<string, SessionListTraceProjection>> {
  const rows = await selectRowsByIds<StoredProjectionRow>(
    reader,
    `SELECT session_id, revision,
            CASE WHEN json_valid(payload, 5) THEN json(payload) END AS payload
       FROM session_list_trace_projection
      WHERE session_id IN (__IDS__)`,
    ids
  );
  const projections = new Map<string, SessionListTraceProjection>();
  for (const row of rows) {
    if (row.revision !== SESSION_LIST_TRACE_PROJECTION_REVISION) {
      continue;
    }
    const parsed = parseStoredProjection(row.payload);
    if (parsed) {
      projections.set(row.session_id, parsed);
    }
  }
  return projections;
}

export async function ensureSessionListTraceProjections(
  prisma: DesktopPrisma,
  ids: string[],
  buildProjection: BuildProjection,
  now: () => string = () => new Date().toISOString()
): Promise<void> {
  const current = await prisma.read((reader) =>
    readSessionListTraceProjections(reader, ids)
  );
  for (const sessionId of ids) {
    if (current.has(sessionId)) {
      continue;
    }
    await prisma.write((writer) =>
      writer.$transaction(async (tx) => {
        const statusRows = await tx.$queryRawUnsafe<Array<{ status: string }>>(
          "SELECT status FROM sessions WHERE id = $1",
          sessionId
        );
        if (statusRows[0]?.status === SESSION_STATUS.ACTIVE) {
          return;
        }
        const rechecked = await readSessionListTraceProjections(tx, [
          sessionId,
        ]);
        if (rechecked.has(sessionId)) {
          return;
        }
        const projection = await buildProjection(tx, sessionId);
        if (!projection) {
          return;
        }
        await tx.$executeRawUnsafe(
          `INSERT INTO session_list_trace_projection
             (session_id, revision, payload, updated_at)
           VALUES ($1, $2, $3, $4)
           ON CONFLICT(session_id) DO UPDATE SET
             revision = excluded.revision,
             payload = excluded.payload,
             updated_at = excluded.updated_at`,
          sessionId,
          SESSION_LIST_TRACE_PROJECTION_REVISION,
          JSON.stringify(projection),
          now()
        );
      })
    );
  }
}

function parseStoredProjection(
  payload: string | null
): SessionListTraceProjection | null {
  if (payload === null) {
    return null;
  }
  let decoded: unknown;
  try {
    decoded = JSON.parse(payload);
  } catch {
    return null;
  }
  const parsed = storedProjectionSchema.safeParse(decoded);
  if (!parsed.success) {
    return null;
  }
  return parsed.data;
}

export async function claimMissingActiveProjections(
  prisma: DesktopPrisma,
  ids: string[]
): Promise<Map<string, string>> {
  const claims = new Map<string, string>();
  try {
    const missing = await prisma.read(async (reader) => {
      const rows = await selectRowsByIds<{ id: string; status: string }>(
        reader,
        "SELECT id, status FROM sessions WHERE id IN (__IDS__)",
        ids
      );
      const activeIds = rows
        .filter((row) => row.status === SESSION_STATUS.ACTIVE)
        .map((row) => row.id);
      const current = await readSessionListTraceProjections(reader, activeIds);
      return activeIds.filter((id) => !current.has(id));
    });
    if (missing.length === 0) {
      return claims;
    }
    await prisma.write(async (writer) => {
      for (const sessionId of missing) {
        if ((await readSessionListTraceProjections(writer, [sessionId])).size) {
          continue;
        }
        const claim = randomUUID();
        const written = await writer.$executeRawUnsafe(
          `INSERT INTO session_list_trace_projection
             (session_id, revision, payload, updated_at)
           SELECT id, $2, '{}', $3 FROM sessions WHERE id = $1
           ON CONFLICT(session_id) DO UPDATE SET
             revision = excluded.revision,
             payload = excluded.payload,
             updated_at = excluded.updated_at`,
          sessionId,
          BUILD_CLAIM_REVISION,
          claim
        );
        if (written > 0) {
          claims.set(sessionId, claim);
        }
      }
    });
  } catch {
    return new Map();
  }
  return claims;
}

export async function promoteClaimedProjections(
  prisma: DesktopPrisma,
  claims: Map<string, string>,
  projections: Map<string, SessionListTraceProjection>
): Promise<void> {
  if (claims.size === 0) {
    return;
  }
  try {
    await prisma.write(async (writer) => {
      for (const [sessionId, claim] of claims) {
        const projection = projections.get(sessionId);
        if (!projection) {
          continue;
        }
        await writer.$executeRawUnsafe(
          `UPDATE session_list_trace_projection
              SET revision = $2, payload = $3, updated_at = $4
            WHERE session_id = $1 AND revision = $5 AND updated_at = $6`,
          sessionId,
          SESSION_LIST_TRACE_PROJECTION_REVISION,
          JSON.stringify(projection),
          new Date().toISOString(),
          BUILD_CLAIM_REVISION,
          claim
        );
      }
    });
  } catch {}
}
