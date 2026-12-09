import type { Prisma } from "./generated/client.js";
import type { DesktopPrisma } from "./prisma-client.js";
import { WriteQueueCancelledError } from "./write-queue.js";

export const SLOW_IMPORT_GROUP_LOG_MS = 1000;

export const SLOW_IMPORT_GROUP_LOG_PREFIX = "sqlite import slow groups";

export const EVICTED_IMPORT_GROUP_FIELD = "evicted";

export type ImportGroupTimer = {
  time<T>(label: string, fn: () => Promise<T>): Promise<T>;
  noteEviction(label: string): void;
  evicted(): boolean;
  report(sessionId: string): void;
};

export function createImportGroupTimer(
  log: (message: string) => void,
  now: () => number = Date.now
): ImportGroupTimer {
  const durationsMs = new Map<string, number>();
  let evictedLabel: string | null = null;
  return {
    async time<T>(label: string, fn: () => Promise<T>): Promise<T> {
      const startedAt = now();
      try {
        return await fn();
      } finally {
        durationsMs.set(
          label,
          (durationsMs.get(label) ?? 0) + (now() - startedAt)
        );
      }
    },
    noteEviction(label: string): void {
      evictedLabel ??= label;
    },
    evicted(): boolean {
      return evictedLabel !== null;
    },
    report(sessionId: string): void {
      const line = formatSlowImportGroups(sessionId, durationsMs, evictedLabel);
      if (line !== null) {
        log(line);
      }
    },
  };
}

export function createImportGroupWriter<TCtx>(input: {
  timer: ImportGroupTimer;
  prisma: Pick<DesktopPrisma, "write">;
  writeToken: string;
  ctx: TCtx;
}): <T>(
  label: string,
  group: (tx: Prisma.TransactionClient, ctx: TCtx) => Promise<T>
) => Promise<T> {
  return (label, group) =>
    input.prisma
      .write(
        (client) =>
          input.timer.time(label, () =>
            client.$transaction((tx) => group(tx, input.ctx))
          ),
        input.writeToken
      )
      .catch((error: unknown) => {
        if (error instanceof WriteQueueCancelledError) {
          input.timer.noteEviction(label);
        }
        throw error;
      });
}

export function formatSlowImportGroups(
  sessionId: string,
  durationsMs: ReadonlyMap<string, number>,
  evictedLabel?: string | null
): string | null {
  const reported = [...durationsMs.entries()]
    .filter(
      ([label, ms]) => ms >= SLOW_IMPORT_GROUP_LOG_MS || label === evictedLabel
    )
    .sort(([, a], [, b]) => b - a);
  if (reported.length === 0 && !evictedLabel) {
    return null;
  }
  const total = [...durationsMs.values()].reduce((sum, ms) => sum + ms, 0);
  const fields = [`${SLOW_IMPORT_GROUP_LOG_PREFIX} ${sessionId}:`];
  if (evictedLabel) {
    fields.push(`${EVICTED_IMPORT_GROUP_FIELD}=${evictedLabel}`);
  }
  for (const [label, ms] of reported) {
    fields.push(`${label}=${ms}ms`);
  }
  fields.push(`(all groups ${total}ms)`);
  return fields.join(" ");
}
