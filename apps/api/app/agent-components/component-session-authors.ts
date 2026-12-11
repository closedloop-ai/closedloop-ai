import "server-only";

import type { Prisma, PrismaClient } from "@repo/database";
import { chunksOf } from "@/lib/chunks-of";
import { mapWithDbConcurrency } from "@/lib/db-fanout";
import type { EvidenceAuthor } from "./author-evidence-order";
import {
  CLOSED_LOOP_AUTHOR_USER_SELECT,
  closedLoopUserAuthor,
} from "./closed-loop-user-author";
import { readEarliestPriorRecordTimes } from "./prior-definition-records";

type SessionAuthorClient = Pick<
  PrismaClient,
  | "sessionDefinitionWrite"
  | "definitionVersion"
  | "agentComponentVersion"
  | "sourceOccurrence"
  | "commitDetail"
>;

export const SESSION_AUTHOR_READ_CHUNK_SIZE = 1000;

export async function resolveSessionAuthorsByDefinitionHash(
  db: SessionAuthorClient,
  organizationId: string,
  definitionHashes: readonly string[]
): Promise<Map<string, EvidenceAuthor[]>> {
  const firstWrites = await readFirstWrites(
    db,
    organizationId,
    definitionHashes
  );
  const byHash = new Map<string, EvidenceAuthor[]>();
  if (firstWrites.size === 0) {
    return byHash;
  }
  const priorRecordAt = await readEarliestPriorRecordTimes(db, organizationId, [
    ...firstWrites.keys(),
  ]);
  const unblocked = [...firstWrites].filter(([hash, write]) => {
    const prior = priorRecordAt.get(hash);
    return !(prior && prior < recordedAt(write));
  });
  const owners = await readWriteOwners(
    db,
    organizationId,
    unblocked.map(([, write]) => write.id)
  );
  for (const [hash, write] of unblocked) {
    const author = sessionAuthorOf(
      write,
      owners.get(write.id) ?? null,
      organizationId
    );
    if (author) {
      byHash.set(hash, [author]);
    }
  }
  return byHash;
}

const WRITE_TIME_SELECT = {
  id: true,
  definitionHash: true,
  writtenAt: true,
  createdAt: true,
} satisfies Prisma.SessionDefinitionWriteSelect;

type SessionWriteRow = Prisma.SessionDefinitionWriteGetPayload<{
  select: typeof WRITE_TIME_SELECT;
}>;

const WRITE_OWNER_SELECT = {
  id: true,
  session: {
    select: {
      artifact: {
        select: {
          createdBy: {
            select: { ...CLOSED_LOOP_AUTHOR_USER_SELECT, organizationId: true },
          },
        },
      },
    },
  },
} satisfies Prisma.SessionDefinitionWriteSelect;

type WriteOwner = Prisma.SessionDefinitionWriteGetPayload<{
  select: typeof WRITE_OWNER_SELECT;
}>["session"]["artifact"]["createdBy"];

async function readFirstWrites(
  db: SessionAuthorClient,
  organizationId: string,
  definitionHashes: readonly string[]
): Promise<Map<string, SessionWriteRow>> {
  const writes = (
    await mapWithDbConcurrency(
      chunksOf([...new Set(definitionHashes)], SESSION_AUTHOR_READ_CHUNK_SIZE),
      (chunk) =>
        db.sessionDefinitionWrite.findMany({
          where: {
            organizationId,
            definitionHash: { in: chunk },
            session: { organizationId, artifact: { organizationId } },
          },
          select: WRITE_TIME_SELECT,
        })
    )
  ).flat();
  const first = new Map<string, SessionWriteRow>();
  for (const write of writes) {
    const known = first.get(write.definitionHash);
    if (!known || compareWrites(write, known) < 0) {
      first.set(write.definitionHash, write);
    }
  }
  return first;
}

async function readWriteOwners(
  db: SessionAuthorClient,
  organizationId: string,
  writeIds: readonly string[]
): Promise<Map<string, WriteOwner>> {
  const rows = (
    await mapWithDbConcurrency(
      chunksOf(writeIds, SESSION_AUTHOR_READ_CHUNK_SIZE),
      (chunk) =>
        db.sessionDefinitionWrite.findMany({
          where: {
            organizationId,
            id: { in: [...chunk] },
            session: { organizationId, artifact: { organizationId } },
          },
          select: WRITE_OWNER_SELECT,
        })
    )
  ).flat();
  return new Map(rows.map((row) => [row.id, row.session.artifact.createdBy]));
}

function recordedAt(write: SessionWriteRow): Date {
  return write.writtenAt ?? write.createdAt;
}

function compareWrites(a: SessionWriteRow, b: SessionWriteRow): number {
  const byTime = recordedAt(a).getTime() - recordedAt(b).getTime();
  if (byTime !== 0) {
    return byTime;
  }
  if (a.id === b.id) {
    return 0;
  }
  return a.id < b.id ? -1 : 1;
}

function sessionAuthorOf(
  write: SessionWriteRow,
  owner: WriteOwner,
  organizationId: string
): EvidenceAuthor | null {
  return owner && owner.organizationId === organizationId
    ? closedLoopUserAuthor(owner, recordedAt(write))
    : null;
}
