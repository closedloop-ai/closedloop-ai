import type { NormalizedSession } from "../collectors/types.js";
import { InvalidTokenCountError } from "../cost/token-counts.js";
import { normalizeTokenUsageCounts } from "./db-helpers.js";
import type { TokenEventRecord } from "./token-event-contract.js";
import { normalizeTokenEventRecord } from "./token-event-identity.js";

export function findUnsafeImportTokenCount(ctx: {
  session: NormalizedSession;
  tokenEventsRecords: TokenEventRecord[];
}): InvalidTokenCountError | null {
  try {
    for (const counts of Object.values(ctx.session.tokensByModel ?? {})) {
      normalizeTokenUsageCounts(counts, "token_usage");
    }
    for (const rec of ctx.tokenEventsRecords) {
      normalizeTokenEventRecord(rec, "token_events");
    }
    return null;
  } catch (error) {
    if (error instanceof InvalidTokenCountError) {
      return error;
    }
    throw error;
  }
}
