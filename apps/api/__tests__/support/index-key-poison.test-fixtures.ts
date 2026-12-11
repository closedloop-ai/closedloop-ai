import { createHash } from "node:crypto";
import {
  AGENT_SESSION_SYNC_SCHEMA_VERSION,
  AgentSessionSyncMode,
  type DesktopAgentSessionsPayload,
  type SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import { withDb } from "@repo/database";
import { createTestUser } from "@/__tests__/utils/db-helpers";

export const BTREE_INDEX_TUPLE_MAX_BYTES = 2704;

export const S3_OBJECT_KEY_MAX_BYTES = 1024;

export function overLimitValue(seed: string): string {
  let digest = seed;
  let out = "";
  while (out.length < 4096) {
    digest = createHash("sha256").update(digest).digest("hex");
    out += digest;
  }
  return out.slice(0, 4096);
}

export function legacyStorableValue(seed: string): string {
  return overLimitValue(seed).slice(0, 600);
}

export async function createSyncFixture(
  organizationId: string,
  machineName: string
): Promise<{
  organizationId: string;
  userId: string;
  computeTargetId: string;
}> {
  const user = await createTestUser(organizationId);
  const target = await withDb((db) =>
    db.computeTarget.create({
      data: {
        organizationId,
        userId: user.id,
        machineName,
        platform: "darwin",
      },
      select: { id: true },
    })
  );
  return { organizationId, userId: user.id, computeTargetId: target.id };
}

export const SESSION_STARTED_AT = new Date("2026-08-24T10:00:00.000Z");
export const SESSION_UPDATED_AT = new Date("2026-08-24T11:00:00.000Z");
export const HEALTHY_SESSION_ID = "ext-healthy-sibling";
export const HEALTHY_HARNESS = "claude-code";

export function buildSession(
  overrides: Partial<SyncedAgentSession>
): SyncedAgentSession {
  return {
    externalSessionId: HEALTHY_SESSION_ID,
    name: "index-key poison session",
    status: "active",
    harness: HEALTHY_HARNESS,
    cwd: "/tmp/worktree",
    model: "claude-opus",
    startedAt: SESSION_STARTED_AT.toISOString(),
    updatedAt: SESSION_UPDATED_AT.toISOString(),
    agents: [],
    events: [],
    tokenUsageByModel: [],
    artifactRefs: [],
    ...overrides,
  } as SyncedAgentSession;
}

export function buildSessionsPayload(
  sessions: SyncedAgentSession[]
): DesktopAgentSessionsPayload {
  return {
    schemaVersion: AGENT_SESSION_SYNC_SCHEMA_VERSION,
    batchId: "8b1f0c72-5f4e-4a1d-9b7e-0f5a1c2d3e4c",
    syncMode: AgentSessionSyncMode.Incremental,
    sessionCount: sessions.length,
    sessions,
  };
}
