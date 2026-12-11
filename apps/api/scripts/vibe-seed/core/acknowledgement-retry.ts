import { randomUUID } from "node:crypto";
import type { handleDesktopAgentSessionsEvent } from "@/lib/desktop-agent-sessions-handler";
import { FixedWindowRateLimiter } from "@/lib/fixed-window-rate-limiter";
import { isRecord } from "@/lib/type-guards";

type IngestFold = typeof handleDesktopAgentSessionsEvent;

export const StallPolicy = {
  Fail: "fail",
  Stop: "stop",
} as const;

export type StallPolicy = (typeof StallPolicy)[keyof typeof StallPolicy];

export function retryUnacknowledgedSessions(
  fold: IngestFold,
  log: (message: string) => void,
  onStall: StallPolicy
): IngestFold {
  return async (payload, context, deps = {}) => {
    const first = await fold(payload, context, deps);
    const batch = readBatch(payload);
    if (!(first.accepted && first.acceptedSessionIds && batch)) {
      return first;
    }
    const { sessions } = batch;
    const acknowledged = new Set<string>();
    let pending = sessions;
    let answered = first.acceptedSessionIds;
    const retryDeps = {
      ...deps,
      rateLimiter: new FixedWindowRateLimiter({
        maxRequests: sessions.length + 1,
      }),
    };
    for (let round = 1; ; round += 1) {
      const progress = acknowledge(pending, answered, acknowledged);
      pending = pending.filter(
        (session) => !acknowledged.has(sessionId(session))
      );
      if (pending.length === 0) {
        return { accepted: true, acceptedSessionIds: [...acknowledged] };
      }
      if (progress === 0) {
        const stalled = `the ingest fold acknowledged none of the ${pending.length} remaining golden session(s) on delivery ${round}: ${pending.map(sessionId).join(", ")}`;
        if (onStall === StallPolicy.Fail) {
          throw new Error(stalled);
        }
        log(`${stalled}; leaving them unpersisted`);
        return { accepted: true, acceptedSessionIds: [...acknowledged] };
      }
      log(
        `delivery ${round}: ${pending.length} golden session(s) unacknowledged; re-sending only those`
      );
      const retry = await fold(
        {
          ...batch.payload,
          batchId: randomUUID(),
          sessionCount: pending.length,
          sessions: pending,
        },
        context,
        retryDeps
      );
      if (!retry.accepted) {
        return retry;
      }
      answered = retry.acceptedSessionIds ?? [];
    }
  };
}

function acknowledge(
  pending: Record<string, unknown>[],
  answered: readonly string[],
  acknowledged: Set<string>
): number {
  const pendingIds = new Set(pending.map(sessionId));
  let added = 0;
  for (const id of answered) {
    if (pendingIds.has(id) && !acknowledged.has(id)) {
      acknowledged.add(id);
      added += 1;
    }
  }
  return added;
}

function readBatch(payload: unknown): {
  payload: Record<string, unknown>;
  sessions: Record<string, unknown>[];
} | null {
  if (!(isRecord(payload) && Array.isArray(payload.sessions))) {
    return null;
  }
  return { payload, sessions: payload.sessions.filter(isRecord) };
}

function sessionId(session: Record<string, unknown>): string {
  return String(session.externalSessionId);
}
