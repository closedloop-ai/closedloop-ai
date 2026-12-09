import {
  type InvocationSyncParent,
  InvocationSyncParentStatus,
  invocationSyncParentSchema,
} from "@repo/api/src/types/invocation-sync-diagnostics";
import { z } from "zod";
import type { DesktopPrisma } from "./prisma-client.js";

export function loadInvocationSyncParents(
  prisma: DesktopPrisma,
  sessionSourceKey: string,
  sessionIds: string[]
): Promise<InvocationSyncParent[]> {
  const ids = [...new Set(sessionIds)].slice(0, 10);
  return prisma.read((reader) =>
    reader.$transaction(async (tx) => {
      const [sessions, outbox] = await Promise.all([
        tx.session.findMany({
          where: { id: { in: ids } },
          select: { id: true },
        }),
        tx.agentSessionSyncOutbox.findMany({
          where: {
            sourceKey: sessionSourceKey,
            externalSessionId: { in: ids },
          },
          select: {
            externalSessionId: true,
            status: true,
            attemptCount: true,
            lastError: true,
            nextAttemptAt: true,
          },
        }),
      ]);
      const present = new Set(sessions.map((row) => row.id));
      const rows = new Map(outbox.map((row) => [row.externalSessionId, row]));
      return ids.map((externalSessionId) => {
        const row = rows.get(externalSessionId);
        return invocationSyncParentSchema.parse({
          externalSessionId,
          sessionPresent: present.has(externalSessionId),
          outboxStatus: row?.status ?? InvocationSyncParentStatus.Absent,
          ...(row ? { attemptCount: row.attemptCount } : {}),
          ...(row?.lastError ? { lastError: row.lastError } : {}),
          ...readNextAttemptAt(row?.nextAttemptAt),
        });
      });
    })
  );
}

function readNextAttemptAt(
  stored: string | null | undefined
):
  | { nextAttemptAt: string }
  | { nextAttemptAtInvalid: true }
  | Record<never, never> {
  if (!stored) {
    return {};
  }
  const parsed = z.iso.datetime().safeParse(stored);
  if (parsed.success) {
    return { nextAttemptAt: parsed.data };
  }
  return { nextAttemptAtInvalid: true };
}
