import { vi } from "vitest";
import { z } from "zod";

type TokenEventFixture = {
  eventCreatedAt: Date;
  estimatedCost: number | null;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
};

const sqlTemplateSchema = z.object({ sql: z.string() });

/**
 * The rows `readSessionTokenEventBuckets` reads, one per token event: a bucket
 * holding a single event attributes exactly as that event, so a unit test can
 * state its stream without modelling Postgres's `width_bucket`.
 */
export function tokenEventBucketRows(
  sessionId: string,
  events: readonly TokenEventFixture[]
) {
  return events.map((event) => ({
    sessionId,
    firstMs: BigInt(event.eventCreatedAt.getTime()),
    costUsd: event.estimatedCost,
    inputTokens: event.inputTokens ?? 0,
    outputTokens: event.outputTokens ?? 0,
    cacheReadTokens: event.cacheReadTokens ?? 0,
    cacheWriteTokens: event.cacheWriteTokens ?? 0,
  }));
}

/**
 * A `$queryRaw` double that answers the token-event bucket statement with
 * `bucketRows` and hands every other statement to `otherQueries`, so a test of
 * a neighbouring raw read is not fed bucket rows.
 */
export function queryRawWithTokenEventBuckets(
  bucketRows: readonly unknown[],
  otherQueries: (...args: unknown[]) => Promise<unknown> = () =>
    Promise.resolve([])
) {
  return vi.fn((query: unknown, ...rest: unknown[]) =>
    isTokenEventBucketQuery(query)
      ? Promise.resolve(bucketRows)
      : otherQueries(query, ...rest)
  );
}

function isTokenEventBucketQuery(query: unknown): boolean {
  const parsed = sqlTemplateSchema.safeParse(query);
  return parsed.success && parsed.data.sql.includes("width_bucket(");
}
