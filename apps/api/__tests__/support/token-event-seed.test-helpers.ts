import { withDb } from "@repo/database";
import { v7 as uuidv7 } from "uuid";

type TokenEventSeed = {
  readonly costs: readonly number[];
  readonly inputTokens: number;
  readonly sessionId: string;
  readonly timestamps: readonly string[];
};

/** One `INSERT … unnest` of `te-<index>` token events, one row per cost. */
export async function insertTokenEventRows({
  costs,
  inputTokens,
  sessionId,
  timestamps,
}: TokenEventSeed) {
  await withDb(
    (db) => db.$executeRaw`
      INSERT INTO agent_session_token_events (
        id, agent_session_id, external_event_id, model, input_tokens,
        output_tokens, cache_read_tokens, cache_write_tokens, estimated_cost,
        event_created_at
      )
      SELECT seed.id, ${sessionId}::uuid, seed.external_event_id,
        'claude-opus-4', ${inputTokens}::bigint, 1, 0, 0,
        seed.estimated_cost, seed.event_created_at
      FROM unnest(
        ${costs.map(() => uuidv7())}::uuid[],
        ${costs.map((_, index) => `te-${index}`)}::text[],
        ${costs}::numeric[],
        ${timestamps}::timestamp[]
      ) AS seed(id, external_event_id, estimated_cost, event_created_at)`
  );
}
