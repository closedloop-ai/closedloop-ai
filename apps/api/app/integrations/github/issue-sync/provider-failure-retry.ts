import type { GitHubSyncRequest } from "@repo/database";
import { githubSyncRequestQueue } from "./request-queue";

export function retryProviderFailure(
  claim: GitHubSyncRequest,
  result: { status: string; retryAfterSeconds?: number | null }
) {
  return githubSyncRequestQueue.reschedule(
    claim,
    result.status,
    result.retryAfterSeconds ?? undefined
  );
}
