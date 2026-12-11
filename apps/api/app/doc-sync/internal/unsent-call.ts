import { InternalCallFailure } from "@repo/realtime-server/internal-call";
import type { DocSyncCallFailure } from "./internal-client";

export function mayHaveReachedDocSync(failure: DocSyncCallFailure): boolean {
  return !UNSENT_CALL_FAILURES.has(failure.failure);
}

const UNSENT_CALL_FAILURES: ReadonlySet<InternalCallFailure> = new Set([
  InternalCallFailure.NotConfigured,
  InternalCallFailure.Invalid,
  InternalCallFailure.TokenUnavailable,
]);
