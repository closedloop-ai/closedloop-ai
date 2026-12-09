import type { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";

export type SessionMeshHookEvent = {
  harness: SessionMeshHarness;
  hookType: string;
  data: Record<string, unknown>;
  localToken?: string;
};

export type SessionMeshHookSink = (
  event: SessionMeshHookEvent
) =>
  | undefined
  | SessionMeshHookResult
  | Promise<undefined | SessionMeshHookResult>;

export type SessionMeshHookResult = {
  awaitContext?: boolean;
  commandResult?: unknown;
  additionalContext?: string;
  receipt?: string;
  wake?: string;
  release?: boolean;
};

export class SessionMeshCommandRejection extends Error {}

export function releaseContextWaiters(
  waiters: Map<string, Set<(result: SessionMeshHookResult) => void>>
): void {
  finishContextWaiters(waiters, { awaitContext: false });
}

export function finishContextWaiters(
  waiters: Map<string, Set<(result: SessionMeshHookResult) => void>>,
  result: SessionMeshHookResult
): void {
  for (const group of waiters.values()) {
    for (const finish of group) {
      finish(result);
    }
  }
  waiters.clear();
}

export function parkContextWaiter(
  waiters: Map<string, Set<(result: SessionMeshHookResult) => void>>,
  key: string,
  isCurrent: () => boolean
): Promise<SessionMeshHookResult> {
  const waiting =
    waiters.get(key) ?? new Set<(result: SessionMeshHookResult) => void>();
  if (waiting.size >= 2 || (waiters.size >= 500 && !waiters.has(key))) {
    return Promise.resolve({});
  }
  return new Promise((resolve) => {
    const finish = (result: SessionMeshHookResult) => {
      clearTimeout(timer);
      waiting.delete(finish);
      if (!waiting.size) {
        waiters.delete(key);
      }
      resolve(isCurrent() ? result : {});
    };
    const timer = setTimeout(() => finish({}), 5000);
    timer.unref();
    waiting.add(finish);
    waiters.set(key, waiting);
  });
}
