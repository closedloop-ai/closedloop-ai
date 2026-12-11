import {
  SESSION_STATUS,
  type SessionStatus,
} from "@repo/api/src/types/session-status";
import type { NormalizedSession } from "../collectors/types.js";
import { TERMINAL_STATUS_SET } from "./db-constants.js";
import type { Prisma } from "./generated/client.js";
import {
  importedMainAgentStatus,
  resolveImportedSessionStatus,
} from "./imported-session-status.js";
import { readSessionSyncWatermarkTarget } from "./session-sync-watermark.js";

type ExistingTerminalSession = {
  status: string;
  endedAt: string | null;
};

type ReconcileInput = {
  existing: ExistingTerminalSession;
  session: Pick<
    NormalizedSession,
    | "sessionId"
    | "endedAt"
    | "apiErrors"
    | "endedOnUnrecoveredError"
    | "messages"
  >;
  mainId: string;
  now: string;
};

export type TerminalReconciliation = {
  status: SessionStatus;
  endedAt: string | null;
};

export async function reconcileTerminalSession(
  tx: Prisma.TransactionClient,
  input: ReconcileInput
): Promise<TerminalReconciliation | null> {
  const { existing, mainId, now, session } = input;
  if (!TERMINAL_STATUS_SET.has(existing.status)) {
    return null;
  }
  const advancedEndedAt = await advanceTerminalEndedAt(tx, input);
  const resolved = resolveImportedSessionStatus(session, false);
  if (resolved !== existing.status) {
    const reconciledEndedAt =
      advancedEndedAt ?? existing.endedAt ?? session.endedAt ?? now;
    const reconciledEndsWithError = resolved === SESSION_STATUS.ERROR ? 1 : 0;
    const healWatermark = await readSessionSyncWatermarkTarget(
      tx,
      session.sessionId,
      now
    );
    await tx.$executeRawUnsafe(
      "UPDATE sessions SET status = $1, ended_at = COALESCE(ended_at, $2), updated_at = COALESCE($3, updated_at), ends_with_error = $4 WHERE id = $5",
      resolved,
      reconciledEndedAt,
      healWatermark,
      reconciledEndsWithError,
      session.sessionId
    );
    await tx.$executeRawUnsafe(
      "UPDATE agents SET status = $1, ended_at = COALESCE(ended_at, $2), updated_at = $3 WHERE id = $4",
      importedMainAgentStatus(resolved),
      reconciledEndedAt,
      now,
      mainId
    );
  }
  return { endedAt: advancedEndedAt ?? existing.endedAt, status: resolved };
}

async function advanceTerminalEndedAt(
  tx: Prisma.TransactionClient,
  input: ReconcileInput
): Promise<string | null> {
  const { existing, mainId, now, session } = input;
  const advanced = laterParsedEnd(existing.endedAt, session.endedAt);
  if (advanced === null) {
    return null;
  }
  const endedAtWatermark = await readSessionSyncWatermarkTarget(
    tx,
    session.sessionId,
    now
  );
  await tx.$executeRawUnsafe(
    "UPDATE sessions SET ended_at = $1, updated_at = COALESCE($2, updated_at) WHERE id = $3",
    advanced,
    endedAtWatermark,
    session.sessionId
  );
  await tx.$executeRawUnsafe(
    "UPDATE agents SET ended_at = $1, updated_at = $2 WHERE id = $3 AND ended_at IS NOT NULL",
    advanced,
    now,
    mainId
  );
  return advanced;
}

function laterParsedEnd(
  storedEndedAt: string | null,
  parsedEndedAt: string | null | undefined
): string | null {
  if (!(storedEndedAt && parsedEndedAt)) {
    return null;
  }
  const storedMs = Date.parse(storedEndedAt);
  const parsedMs = Date.parse(parsedEndedAt);
  if (!(Number.isFinite(storedMs) && Number.isFinite(parsedMs))) {
    return null;
  }
  return parsedMs > storedMs ? parsedEndedAt : null;
}
