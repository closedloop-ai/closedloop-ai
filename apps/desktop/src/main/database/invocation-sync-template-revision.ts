import {
  AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
  AGENT_COMPONENT_INVOCATION_SYNC_STATE_SESSION_ID,
} from "../agent-sync/agent-component-invocation-sync-constants.js";

export type InvocationSyncRevisionWriter = {
  $executeRawUnsafe(query: string, ...values: unknown[]): Promise<number>;
};

export async function bumpInvocationSyncTemplateRevision(
  tx: InvocationSyncRevisionWriter,
  nowIso: string
): Promise<void> {
  await tx.$executeRawUnsafe(
    `INSERT INTO agent_component_invocation_sync_cursors
       (source_key, external_session_id, external_generation_id,
        source_sequence, updated_at)
     VALUES ($1, $2, $2, 1, $3)
     ON CONFLICT (source_key, external_session_id) DO UPDATE SET
       source_sequence = agent_component_invocation_sync_cursors.source_sequence + 1,
       updated_at = excluded.updated_at`,
    AGENT_COMPONENT_INVOCATION_SYNC_SOURCE_KEY,
    AGENT_COMPONENT_INVOCATION_SYNC_STATE_SESSION_ID,
    nowIso
  );
}
