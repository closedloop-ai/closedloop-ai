import type { TokenEventCostPoint } from "@repo/api/src/types/agent-session";
import type { SessionEventCounts } from "../agent-sync/agent-session-sync-source.js";
import type { DesktopPrisma } from "./prisma-client.js";
import {
  createSessionInvocationTreeReader,
  type SessionInvocationTreeRequest,
  type SessionInvocationTreeRows,
} from "./session-invocation-tree-read.js";
import { selectSessionEventCounts } from "./sync-source-bounded-reads.js";

export function createSessionDetailReaders(prisma: DesktopPrisma): {
  loadSessionEventCounts: (
    ids: string[]
  ) => Promise<Map<string, SessionEventCounts>>;
  loadSessionTokenEvents: (sessionId: string) => Promise<TokenEventCostPoint[]>;
  loadSessionInvocationTree: (
    input: SessionInvocationTreeRequest
  ) => Promise<SessionInvocationTreeRows | null>;
} {
  return {
    loadSessionEventCounts: (ids: string[]) =>
      prisma.read((reader) => selectSessionEventCounts(reader, ids)),
    loadSessionTokenEvents: (sessionId: string) =>
      readSessionTokenCostPoints(prisma, sessionId),
    ...createSessionInvocationTreeReader(prisma),
  };
}

async function readSessionTokenCostPoints(
  prisma: DesktopPrisma,
  sessionId: string
): Promise<TokenEventCostPoint[]> {
  const rows = await prisma.read((reader) =>
    reader.$queryRawUnsafe<
      { created_at: string; cost_usd_estimated: number | null }[]
    >(
      "SELECT created_at, cost_usd_estimated FROM token_events WHERE session_id = ? ORDER BY created_at",
      sessionId
    )
  );
  const result: TokenEventCostPoint[] = [];
  for (const row of rows) {
    const tMs = Date.parse(row.created_at);
    if (!Number.isFinite(tMs)) {
      continue;
    }
    result.push({ tMs, costUsd: row.cost_usd_estimated ?? 0 });
  }
  return result;
}
