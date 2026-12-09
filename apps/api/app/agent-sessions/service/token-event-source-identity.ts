import { isDeepStrictEqual } from "node:util";
import type { SyncedAgentSessionTokenEvent } from "@repo/api/src/types/agent-session";
import {
  type TokenSourceIdentity,
  TokenSourceIdentityAvailability,
  tokenSourceIdentitySchema,
} from "@repo/api/src/types/token-cost-provenance";
import { Prisma } from "@repo/database";
import type { AgentSessionUpsertTx } from "./records";

export const TOKEN_EVENT_WRITE_CHUNK_SIZE = 500;

export type SourceIdentityCorrection = {
  event: SyncedAgentSessionTokenEvent;
  storedOwner: string | null;
  grown: boolean;
  sentAs: string;
};

type SourceIdentityMatchRow = {
  position: number;
  externalEventId: string;
  agentExternalId: string | null;
  grown: boolean;
};

export async function readSourceIdentityCorrections(
  tx: AgentSessionUpsertTx,
  artifactId: string,
  organizationId: string,
  events: readonly SyncedAgentSessionTokenEvent[]
): Promise<SourceIdentityCorrection[]> {
  const matches: SourceIdentityMatchRow[] = [];
  const inOrganization = Prisma.sql`EXISTS (
    SELECT 1 FROM artifacts
     WHERE artifacts.id = ${artifactId}::uuid
       AND artifacts.organization_id = ${organizationId}::uuid
  )`;
  for (
    let start = 0;
    start < events.length;
    start += TOKEN_EVENT_WRITE_CHUNK_SIZE
  ) {
    const incoming = Prisma.sql`(VALUES ${Prisma.join(
      events.slice(start, start + TOKEN_EVENT_WRITE_CHUNK_SIZE).map(
        (event, index) => Prisma.sql`(
            ${start + index}::int,
            ${JSON.stringify(event.sourceIdentity)}::jsonb,
            ${new Date(event.createdAt)}::timestamp(3)
          )`
      )
    )}) AS incoming (position, source_identity, event_created_at)`;
    matches.push(
      ...(await tx.$queryRaw<SourceIdentityMatchRow[]>`
        SELECT incoming.position,
               stored.external_event_id AS "externalEventId",
               stored.agent_external_id AS "agentExternalId",
               false AS grown
          FROM ${incoming}
          JOIN agent_session_token_events AS stored
            ON stored.agent_session_id = ${artifactId}::uuid
           AND stored.source_identity = incoming.source_identity
         WHERE ${inOrganization}
        UNION
        SELECT incoming.position,
               stored.external_event_id,
               stored.agent_external_id,
               stored.source_identity IS DISTINCT FROM incoming.source_identity
          FROM ${incoming}
          JOIN agent_session_token_events AS stored
            ON stored.agent_session_id = ${artifactId}::uuid
           AND ${storedIsSameOrEarlierVersionSql()}
         WHERE ${inOrganization}
      `)
    );
  }

  const idCount = (match: SourceIdentityMatchRow) => {
    const identity = events[match.position]?.sourceIdentity;
    return identity?.availability === TokenSourceIdentityAvailability.Available
      ? identity.sourceRecordIds.length
      : 0;
  };
  const byStoredRow = new Map<string, SourceIdentityCorrection>();
  for (const match of matches.sort(
    (left, right) =>
      idCount(left) - idCount(right) ||
      left.position - right.position ||
      compareText(left.externalEventId, right.externalEventId)
  )) {
    const event = events[match.position];
    if (event) {
      byStoredRow.set(match.externalEventId, {
        event: { ...event, externalEventId: match.externalEventId },
        storedOwner: match.agentExternalId,
        grown: match.grown,
        sentAs: event.externalEventId,
      });
    }
  }
  return [...byStoredRow.values()];
}

export function isEarlierVersionOfStored(
  event: SyncedAgentSessionTokenEvent,
  storedIdentity: unknown
): boolean {
  const incoming = event.sourceIdentity;
  if (
    incoming?.availability !== TokenSourceIdentityAvailability.Available ||
    storedIdentity == null ||
    isDeepStrictEqual(incoming, storedIdentity)
  ) {
    return false;
  }
  const stored = tokenSourceIdentitySchema.safeParse(storedIdentity);
  if (
    !stored.success ||
    stored.data.availability !== TokenSourceIdentityAvailability.Available ||
    stored.data.scheme !== incoming.scheme
  ) {
    return false;
  }
  const storedIds = stored.data.sourceRecordIds;
  return (
    incoming.sourceRecordIds.length < storedIds.length &&
    incoming.sourceRecordIds.every((id, index) => id === storedIds[index])
  );
}

export function storedIsAVersionOfIncomingSql(
  stored: Prisma.Sql = Prisma.raw("stored"),
  incoming: Prisma.Sql = Prisma.raw("incoming")
): Prisma.Sql {
  const [storedIds, incomingIds] = sourceRecordIdsSql(stored, incoming);
  return Prisma.sql`${sameRecordSql(stored, incoming)}
    AND (
      ${idsArePrefixSql(storedIds, incomingIds)}
      OR ${idsArePrefixSql(incomingIds, storedIds)}
    )`;
}

function storedIsSameOrEarlierVersionSql(): Prisma.Sql {
  const [stored, incoming] = [Prisma.raw("stored"), Prisma.raw("incoming")];
  const [storedIds, incomingIds] = sourceRecordIdsSql(stored, incoming);
  return Prisma.sql`${sameRecordSql(stored, incoming)}
    AND ${idsArePrefixSql(storedIds, incomingIds)}`;
}

function sameRecordSql(stored: Prisma.Sql, incoming: Prisma.Sql): Prisma.Sql {
  const [storedIds, incomingIds] = sourceRecordIdsSql(stored, incoming);
  return Prisma.sql`${stored}.event_created_at = ${incoming}.event_created_at
    AND ${stored}.source_identity ->> 'availability' = ${TokenSourceIdentityAvailability.Available}
    AND ${stored}.source_identity ->> 'scheme' = ${incoming}.source_identity ->> 'scheme'
    AND ${storedIds} ->> 0 = ${incomingIds} ->> 0`;
}

function sourceRecordIdsSql(
  stored: Prisma.Sql,
  incoming: Prisma.Sql
): [stored: Prisma.Sql, incoming: Prisma.Sql] {
  return [
    Prisma.sql`${stored}.source_identity -> 'sourceRecordIds'`,
    Prisma.sql`${incoming}.source_identity -> 'sourceRecordIds'`,
  ];
}

function idsArePrefixSql(shorter: Prisma.Sql, longer: Prisma.Sql): Prisma.Sql {
  return Prisma.sql`CASE
    WHEN jsonb_typeof(${shorter}) = 'array'
     AND jsonb_typeof(${longer}) = 'array'
    THEN ${shorter} = (
      SELECT jsonb_agg(prefix.id ORDER BY prefix.position)
        FROM jsonb_array_elements(${longer})
             WITH ORDINALITY AS prefix (id, position)
       WHERE prefix.position <= jsonb_array_length(${shorter})
    )
    ELSE false
  END`;
}

export function hasAvailableSourceIdentity(
  sourceIdentity: TokenSourceIdentity | undefined
): boolean {
  return (
    sourceIdentity?.availability === TokenSourceIdentityAvailability.Available
  );
}

export function firstRowPerAvailableSourceIdentity<
  Row extends { sourceIdentity?: TokenSourceIdentity },
>(rows: readonly Row[]): Row[] {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const identity = row.sourceIdentity;
    if (identity?.availability !== TokenSourceIdentityAvailability.Available) {
      return true;
    }
    const key = JSON.stringify([identity.scheme, identity.sourceRecordIds]);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

export function shorterVersionsInPayload(
  events: readonly SyncedAgentSessionTokenEvent[]
): Set<string> {
  const triesByInstant = new Map<string, SourceRecordIdTrie>();
  const endNodes: { externalEventId: string; node: SourceRecordIdTrie }[] = [];
  for (const event of events) {
    const identity = event.sourceIdentity;
    if (identity?.availability !== TokenSourceIdentityAvailability.Available) {
      continue;
    }
    const key = JSON.stringify([Date.parse(event.createdAt), identity.scheme]);
    const root = triesByInstant.get(key) ?? { children: new Map() };
    triesByInstant.set(key, root);
    endNodes.push({
      externalEventId: event.externalEventId,
      node: identity.sourceRecordIds.reduce(childTrie, root),
    });
  }
  return new Set(
    endNodes
      .filter(({ node }) => node.children.size > 0)
      .map(({ externalEventId }) => externalEventId)
  );
}

type SourceRecordIdTrie = { children: Map<string, SourceRecordIdTrie> };

function childTrie(
  node: SourceRecordIdTrie,
  sourceRecordId: string
): SourceRecordIdTrie {
  const child = node.children.get(sourceRecordId) ?? { children: new Map() };
  node.children.set(sourceRecordId, child);
  return child;
}

export function mayBeEarlierVersionOfStored(
  event: SyncedAgentSessionTokenEvent,
  storedIdentity: unknown
): boolean {
  if (
    event.sourceIdentity?.availability ===
    TokenSourceIdentityAvailability.Available
  ) {
    return false;
  }
  const stored = tokenSourceIdentitySchema.safeParse(storedIdentity);
  return (
    stored.success &&
    stored.data.availability === TokenSourceIdentityAvailability.Available &&
    stored.data.sourceRecordIds.length > 1
  );
}

function compareText(left: string, right: string): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}
