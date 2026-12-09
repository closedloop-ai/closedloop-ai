import type { NormalizedSession } from "../collectors/types.js";
import type { Prisma } from "./generated/client.js";
import { enqueueSessionLaneResyncInTx } from "./session-created-at-sync-obligation.js";

const MAX_FOUR_DIGIT_YEAR_MS = Date.parse("9999-12-31T23:59:59.999Z");

export type ImportedSessionCreatedAt =
  | { value: string; fromFile: true }
  | { value: string | null; fromFile: false };

export function importedSessionCreatedAt(
  session: Pick<NormalizedSession, "fileCreatedAt" | "startedAt">
): ImportedSessionCreatedAt {
  const fromFile = usableInstantIso(session.fileCreatedAt);
  if (fromFile !== null) {
    return { value: fromFile, fromFile: true };
  }
  return {
    value:
      session.startedAt == null
        ? null
        : usableInstantIso(Date.parse(session.startedAt)),
    fromFile: false,
  };
}

export function mergeSessionCreatedAt(
  stored: string | null,
  incoming: ImportedSessionCreatedAt
): string | null {
  if (incoming.value === null) {
    return stored;
  }
  const storedMs = stored === null ? Number.NaN : Date.parse(stored);
  if (!Number.isFinite(storedMs)) {
    return incoming.value;
  }
  if (!incoming.fromFile) {
    return stored;
  }
  return Date.parse(incoming.value) < storedMs ? incoming.value : stored;
}

export async function writeImportedSessionCreatedAt(
  tx: Pick<Prisma.TransactionClient, "$executeRawUnsafe" | "$queryRawUnsafe">,
  args: { sessionId: string; createdAt: string; now: string }
): Promise<void> {
  await tx.$executeRawUnsafe(
    "UPDATE sessions SET created_at = $1 WHERE id = $2",
    args.createdAt,
    args.sessionId
  );
  await enqueueSessionLaneResyncInTx(tx, {
    sessionIds: [args.sessionId],
    now: args.now,
  });
}

function usableInstantIso(ms: number | undefined): string | null {
  if (
    ms === undefined ||
    !Number.isFinite(ms) ||
    ms <= 0 ||
    ms > MAX_FOUR_DIGIT_YEAR_MS
  ) {
    return null;
  }
  return new Date(ms).toISOString();
}
