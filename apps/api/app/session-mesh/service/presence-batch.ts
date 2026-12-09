import {
  SESSION_MESH_PRESENCE_UNREADABLE_CODE,
  SESSION_MESH_PRESENCE_WRITE_FAILED_CODE,
  SessionMeshForbiddenCode,
  type SessionMeshPresenceInput,
  sessionMeshPresenceAgentIdValidator,
  sessionMeshPresenceValidator,
} from "@repo/api/src/types/session-mesh";
import { log } from "@repo/observability/log";
import type { RecordWriteInTransaction } from "@/lib/record-write-in-transaction";
import { readPendingWakes } from "./wake";

type PresenceBatchResult = { agentId: string; ok: boolean; code?: string };
type UpsertPresence<T> = (
  presence: SessionMeshPresenceInput,
  recordWrite: RecordWriteInTransaction<T> | undefined
) => Promise<{ ok: boolean }>;

const PRESENCE_WRITE_FAILED_MESSAGE = "Failed to update Session Mesh presence";

export async function writePresenceBatch<T>(
  input: { organizationId: string; userId: string; presences: unknown[] },
  upsert: UpsertPresence<T>,
  recordWrite?: RecordWriteInTransaction<T>
): Promise<{
  results: PresenceBatchResult[];
  wakes: { agentId: string; messageIds: string[] }[];
}> {
  const results: PresenceBatchResult[] = [];
  const wakeable: string[] = [];
  for (const raw of input.presences) {
    const parsed = sessionMeshPresenceValidator.safeParse(raw);
    if (!parsed.success) {
      const named = sessionMeshPresenceAgentIdValidator.safeParse(raw);
      if (named.success) {
        results.push({
          agentId: named.data.agentId,
          ok: false,
          code: SESSION_MESH_PRESENCE_UNREADABLE_CODE,
        });
      }
      continue;
    }
    const presence = parsed.data;
    const written = await upsertOne(presence, upsert, recordWrite);
    results.push({ agentId: presence.agentId, ...written });
    if (written.ok && presence.context.wakeable === true) {
      wakeable.push(presence.agentId);
    }
  }
  const wakes =
    wakeable.length > 0
      ? await readWakesOrNone({
          organizationId: input.organizationId,
          userId: input.userId,
          agentIds: wakeable,
        })
      : [];
  return { results, wakes };
}

async function readWakesOrNone(
  input: Parameters<typeof readPendingWakes>[0]
): ReturnType<typeof readPendingWakes> {
  try {
    return await readPendingWakes(input);
  } catch (error) {
    log.error(PRESENCE_WRITE_FAILED_MESSAGE, { error });
    return [];
  }
}

async function upsertOne<T>(
  presence: SessionMeshPresenceInput,
  upsert: UpsertPresence<T>,
  recordWrite: RecordWriteInTransaction<T> | undefined
): Promise<{ ok: boolean; code?: string }> {
  let recorded = false;
  const record: RecordWriteInTransaction<T> | undefined =
    recordWrite &&
    (async (tx, written) => {
      await recordWrite(tx, written);
      recorded = true;
    });
  try {
    const result = await upsert(presence, record);
    return result.ok
      ? { ok: true }
      : { ok: false, code: SessionMeshForbiddenCode.AgentForbidden };
  } catch (error) {
    if (recorded) {
      throw error;
    }
    log.error(PRESENCE_WRITE_FAILED_MESSAGE, {
      error,
      agentId: presence.agentId,
    });
    return { ok: false, code: SESSION_MESH_PRESENCE_WRITE_FAILED_CODE };
  }
}
