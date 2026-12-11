import {
  type WriteDispatchProbe,
  WriteDispatchState,
  WriteQueueTaskPhase,
  type WriteQueueTaskToken,
} from "../write-queue.js";

export const WRITE_DISPATCH_MIRROR_TTL_MS = 600_000;

export const WRITE_DISPATCH_MIRROR_MAX_TOKENS = 1024;

type MirrorEntry = {
  state: WriteDispatchState;
  taskSeq: number;
  touchedAtMs: number;
};

export type WriteDispatchMirror = {
  observe(
    token: WriteQueueTaskToken,
    phase: WriteQueueTaskPhase,
    taskSeq: number
  ): void;
  probe(token: WriteQueueTaskToken): WriteDispatchProbe;
  reset(): void;
  size(): number;
};

export function createWriteDispatchMirror(options?: {
  now?: () => number;
  ttlMs?: number;
  maxTokens?: number;
}): WriteDispatchMirror {
  const now = options?.now ?? Date.now;
  const ttlMs = options?.ttlMs ?? WRITE_DISPATCH_MIRROR_TTL_MS;
  const maxTokens = options?.maxTokens ?? WRITE_DISPATCH_MIRROR_MAX_TOKENS;
  const entries = new Map<WriteQueueTaskToken, MirrorEntry>();

  const sweep = (nowMs: number): void => {
    for (const [token, entry] of entries) {
      if (nowMs - entry.touchedAtMs < ttlMs) {
        break;
      }
      entries.delete(token);
    }
    while (entries.size > maxTokens) {
      const oldest = entries.keys().next();
      if (oldest.done) {
        break;
      }
      entries.delete(oldest.value);
    }
  };

  return {
    observe(
      token: WriteQueueTaskToken,
      phase: WriteQueueTaskPhase,
      taskSeq: number
    ): void {
      const previous = entries.get(token);
      const state = nextState(phase, previous, taskSeq);
      if (state === null) {
        return;
      }
      const nowMs = now();
      entries.delete(token);
      entries.set(token, { state, taskSeq, touchedAtMs: nowMs });
      sweep(nowMs);
    },

    probe(token: WriteQueueTaskToken): WriteDispatchProbe {
      const entry = entries.get(token);
      if (!entry) {
        return { state: WriteDispatchState.Absent, taskSeq: null };
      }
      return { state: entry.state, taskSeq: entry.taskSeq };
    },

    reset(): void {
      entries.clear();
    },

    size(): number {
      return entries.size;
    },
  };
}

function nextState(
  phase: WriteQueueTaskPhase,
  previous: MirrorEntry | undefined,
  taskSeq: number
): WriteDispatchState | null {
  if (phase === WriteQueueTaskPhase.Dispatched) {
    return WriteDispatchState.Dispatched;
  }
  if (phase === WriteQueueTaskPhase.Queued) {
    if (!previous || taskSeq > previous.taskSeq) {
      return WriteDispatchState.Queued;
    }
    return previous.state;
  }
  if (phase === WriteQueueTaskPhase.Settled) {
    return previous?.state ?? WriteDispatchState.Dispatched;
  }
  return null;
}
