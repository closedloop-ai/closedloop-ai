import type {
  SessionPR,
  SyncedAgentSession,
} from "@repo/api/src/types/agent-session";
import type { Prisma } from "@repo/database";
import { sessionPrSchema } from "@/lib/desktop-agent-sessions-schema";
import { isPrRefContinuationPart } from "./artifact-links/session-pr-link-merge";
import { parseJsonArray } from "./coercion";

export function resolvePullRequestsBlobPatchInput(
  session: SyncedAgentSession,
  storedPullRequests: Prisma.JsonValue | undefined
): SyncedAgentSession["prs"] | undefined {
  if (isPrRefContinuationPart(session)) {
    if (
      !session.prs ||
      session.prs.length === 0 ||
      storedPullRequests === undefined
    ) {
      return undefined;
    }
    return appendPullRequestsPage(
      parseJsonArray(storedPullRequests, sessionPrSchema),
      session.prs
    );
  }
  if (session.prs !== undefined) {
    return session.prs;
  }
  return session.prRefs === undefined ? undefined : null;
}

export function appendPullRequestsPage(
  stored: readonly SessionPR[],
  page: readonly SessionPR[]
): SessionPR[] {
  const merged = [...stored];
  const present = new Set(merged.map(pullRequestEntryKey));
  for (const entry of page) {
    const key = pullRequestEntryKey(entry);
    if (!present.has(key)) {
      present.add(key);
      merged.push(entry);
    }
  }
  return merged;
}

function pullRequestEntryKey(entry: SessionPR): string {
  return JSON.stringify([entry.num, entry.title, entry.status]);
}
