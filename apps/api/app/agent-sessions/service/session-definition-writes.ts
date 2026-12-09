import {
  isDefinitionHash,
  MAX_SESSION_DEFINITION_WRITE_HASHES,
} from "@repo/api/src/types/session-definition-writes";
import { Prisma } from "@repo/database";
import { isWithinTrustedFutureBoundary } from "@/lib/trusted-timestamp";
import type { AgentSessionUpsertTx } from "./records";
import { EARLIEST_PLAUSIBLE_CREATED_AT_MS } from "./session-created-at";

export async function recordSessionDefinitionWrites(
  tx: AgentSessionUpsertTx,
  input: {
    organizationId: string;
    sessionId: string;
    definitionHashes: readonly string[] | undefined;
    definitionWriteTimes: Readonly<Record<string, string>> | undefined;
    syncTimestamp: Date;
  }
): Promise<SessionDefinitionWriteDrops> {
  const { definitionHashes, droppedMalformedHashes, droppedOverCapHashes } =
    admitDefinitionHashes(input.definitionHashes ?? []);
  if (definitionHashes.length === 0) {
    return {
      droppedImplausibleTimes: 0,
      droppedMalformedHashes,
      droppedOverCapHashes,
    };
  }
  const { writtenAtByHash, dropped } = plausibleWriteTimes(
    definitionHashes,
    input.definitionWriteTimes,
    input.syncTimestamp
  );
  await tx.sessionDefinitionWrite.createMany({
    data: definitionHashes.map((definitionHash) => ({
      organizationId: input.organizationId,
      sessionId: input.sessionId,
      definitionHash,
      writtenAt: writtenAtByHash.get(definitionHash) ?? null,
    })),
    skipDuplicates: true,
  });
  if (writtenAtByHash.size > 0) {
    await lowerStoredWriteTimes(tx, input.sessionId, writtenAtByHash);
  }
  return {
    droppedImplausibleTimes: dropped,
    droppedMalformedHashes,
    droppedOverCapHashes,
  };
}

function plausibleWriteTimes(
  definitionHashes: readonly string[],
  times: Readonly<Record<string, string>> | undefined,
  syncTimestamp: Date
): { writtenAtByHash: Map<string, Date>; dropped: number } {
  const writtenAtByHash = new Map<string, Date>();
  let dropped = 0;
  for (const hash of definitionHashes) {
    const raw = times && Object.hasOwn(times, hash) ? times[hash] : undefined;
    if (raw === undefined) {
      continue;
    }
    const writtenAt = new Date(Date.parse(raw));
    if (
      writtenAt.getTime() > EARLIEST_PLAUSIBLE_CREATED_AT_MS &&
      isWithinTrustedFutureBoundary(writtenAt, syncTimestamp)
    ) {
      writtenAtByHash.set(hash, writtenAt);
    } else {
      dropped++;
    }
  }
  return { writtenAtByHash, dropped };
}

async function lowerStoredWriteTimes(
  tx: AgentSessionUpsertTx,
  sessionId: string,
  writtenAtByHash: ReadonlyMap<string, Date>
): Promise<void> {
  const rows = [...writtenAtByHash].map(
    ([hash, writtenAt]) =>
      Prisma.sql`(${hash}, (${writtenAt.toISOString()}::timestamptz AT TIME ZONE 'UTC'))`
  );
  await tx.$executeRaw`
    UPDATE "session_definition_writes" AS w
    SET "written_at" = v.written_at
    FROM (VALUES ${Prisma.join(rows)}) AS v(definition_hash, written_at)
    WHERE w."session_id" = ${sessionId}::uuid
      AND w."definition_hash" = v.definition_hash
      AND (w."written_at" IS NULL OR w."written_at" > v.written_at)
  `;
}

export type SessionDefinitionWriteDrops = {
  droppedImplausibleTimes: number;
  droppedMalformedHashes: number;
  droppedOverCapHashes: number;
};

function admitDefinitionHashes(raw: readonly string[]): {
  definitionHashes: string[];
  droppedMalformedHashes: number;
  droppedOverCapHashes: number;
} {
  const admitted = new Set<string>();
  const overCap = new Set<string>();
  let droppedMalformedHashes = 0;
  for (const value of raw) {
    if (!isDefinitionHash(value)) {
      droppedMalformedHashes++;
    } else if (admitted.size < MAX_SESSION_DEFINITION_WRITE_HASHES) {
      admitted.add(value);
    } else if (!admitted.has(value)) {
      overCap.add(value);
    }
  }
  return {
    definitionHashes: [...admitted],
    droppedMalformedHashes,
    droppedOverCapHashes: overCap.size,
  };
}
