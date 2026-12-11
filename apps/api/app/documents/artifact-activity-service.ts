import {
  ARTIFACT_ACTIVITY_LIST_DEFAULT_LIMIT,
  ARTIFACT_ACTIVITY_LIST_MAX_LIMIT,
  type ArtifactActivityEvent,
  type ListActivityEventsInput,
  type ListActivityEventsResult,
  listActivityEventsInputSchema,
  type RecordActivityEventInput,
  type RecordActivityEventsInput,
  recordActivityEventInputSchema,
  recordActivityEventsInputSchema,
} from "@repo/api/src/types/artifact-activity";
import type { JsonValue } from "@repo/api/src/types/common";
import {
  Prisma,
  type ArtifactActivityEvent as PrismaArtifactActivityEvent,
  type TransactionClient,
  withDb,
} from "@repo/database";
import { chunksOf } from "@/lib/chunks-of";
import { POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";

function toJsonInput(
  value: JsonValue | null | undefined
): Prisma.InputJsonValue | typeof Prisma.JsonNull | typeof Prisma.DbNull {
  if (value === undefined) {
    return Prisma.DbNull;
  }
  if (value === null) {
    return Prisma.JsonNull;
  }
  return value as Prisma.InputJsonValue;
}

export function fromJsonColumn(value: unknown): JsonValue | null {
  if (value === null || value === undefined) {
    return null;
  }
  if (value === Prisma.JsonNull) {
    return null;
  }
  return value as JsonValue;
}

function toActivityEvent(row: ActivityEventRow): ArtifactActivityEvent {
  return {
    id: row.id,
    organizationId: row.organizationId,
    artifactId: row.artifactId,
    actorType: row.actorType as ArtifactActivityEvent["actorType"],
    actorId: row.actorId,
    action: row.action as ArtifactActivityEvent["action"],
    before: fromJsonColumn(row.before),
    after: fromJsonColumn(row.after),
    createdAt: row.createdAt,
  };
}

async function recordActivityEvent(
  input: RecordActivityEventInput,
  client?: TransactionClient
): Promise<ArtifactActivityEvent> {
  const parsed = recordActivityEventInputSchema.parse(input);

  const row = client
    ? await insertActivityEvent(client, parsed)
    : await withDb.tx((tx) => insertActivityEvent(tx, parsed));

  return toActivityEvent(row);
}

async function insertActivityEvent(
  tx: TransactionClient,
  parsed: RecordActivityEventInput
): Promise<PrismaArtifactActivityEvent> {
  const artifact = await tx.artifact.findFirst({
    where: {
      id: parsed.artifactId,
      organizationId: parsed.organizationId,
    },
    select: { id: true },
  });
  if (artifact === null) {
    throw new Error(
      `artifact ${parsed.artifactId} not found in organization ${parsed.organizationId}`
    );
  }

  return await tx.artifactActivityEvent.create({
    data: {
      organizationId: parsed.organizationId,
      artifactId: parsed.artifactId,
      actorType: parsed.actorType,
      actorId: parsed.actorId ?? null,
      action: parsed.action,
      before: toJsonInput(parsed.before),
      after: toJsonInput(parsed.after),
      transactionId: parsed.transactionId ?? null,
      undoOfTransactionId: parsed.undoOfTransactionId ?? null,
    },
  });
}

async function recordActivityEvents(
  input: RecordActivityEventsInput,
  client?: TransactionClient
): Promise<number> {
  const parsed = recordActivityEventsInputSchema.parse(input);
  if (parsed.events.length === 0) {
    return 0;
  }

  return client
    ? await insertActivityEvents(client, parsed)
    : await withDb.tx((tx) => insertActivityEvents(tx, parsed));
}

async function insertActivityEvents(
  tx: TransactionClient,
  parsed: RecordActivityEventsInput
): Promise<number> {
  let inserted = 0;
  for (const events of chunksOf(
    parsed.events,
    ACTIVITY_EVENT_WRITE_CHUNK_SIZE
  )) {
    const artifactIds = [...new Set(events.map((e) => e.artifactId))];
    const owned = await tx.artifact.findMany({
      where: {
        id: { in: artifactIds },
        organizationId: parsed.organizationId,
      },
      select: { id: true },
    });
    const ownedIds = new Set(owned.map((row) => row.id));
    const rows = events
      .filter((event) => ownedIds.has(event.artifactId))
      .map((event) => ({
        organizationId: parsed.organizationId,
        artifactId: event.artifactId,
        actorType: event.actorType,
        actorId: event.actorId ?? null,
        action: event.action,
        before: toJsonInput(event.before),
        after: toJsonInput(event.after),
        transactionId: parsed.transactionId ?? null,
        undoOfTransactionId: parsed.undoOfTransactionId ?? null,
      }));
    if (rows.length === 0) {
      continue;
    }
    const result = await tx.artifactActivityEvent.createMany({ data: rows });
    inserted += result.count;
  }
  return inserted;
}

async function listActivityEvents(
  input: ListActivityEventsInput
): Promise<ListActivityEventsResult> {
  const parsed = listActivityEventsInputSchema.parse(input);

  const take = Math.min(
    parsed.limit ?? ARTIFACT_ACTIVITY_LIST_DEFAULT_LIMIT,
    ARTIFACT_ACTIVITY_LIST_MAX_LIMIT
  );

  const rows = await withDb((db) =>
    db.artifactActivityEvent.findMany({
      where: {
        organizationId: parsed.organizationId,
        artifactId: parsed.artifactId,
      },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      take: take + 1,
      ...(parsed.cursor ? { cursor: { id: parsed.cursor }, skip: 1 } : {}),
      select: ACTIVITY_EVENT_SELECT,
    })
  );

  const hasMore = rows.length > take;
  const pageRows = hasMore ? rows.slice(0, take) : rows;
  const items = pageRows.map(toActivityEvent);
  const nextCursor = hasMore ? (pageRows.at(-1)?.id ?? null) : null;

  return { items, nextCursor };
}

export const artifactActivityService = {
  recordActivityEvent,
  recordActivityEvents,
  listActivityEvents,
};

export const BIND_PARAMETERS_PER_ACTIVITY_EVENT_ROW = 11;

export const ACTIVITY_EVENT_WRITE_CHUNK_SIZE = Math.max(
  1,
  Math.floor(
    POSTGRES_MAX_ACCEPTED_BIND_PARAMETERS /
      BIND_PARAMETERS_PER_ACTIVITY_EVENT_ROW
  )
);

type ActivityEventRow = Pick<
  PrismaArtifactActivityEvent,
  | "id"
  | "organizationId"
  | "artifactId"
  | "actorType"
  | "actorId"
  | "action"
  | "before"
  | "after"
  | "createdAt"
>;

const ACTIVITY_EVENT_SELECT = {
  id: true,
  organizationId: true,
  artifactId: true,
  actorType: true,
  actorId: true,
  action: true,
  before: true,
  after: true,
  createdAt: true,
} as const satisfies Record<keyof ActivityEventRow, true>;
