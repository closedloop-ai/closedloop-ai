import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import {
  type TokenSourceIdentity,
  TokenSourceIdentityAvailability,
} from "@repo/api/src/types/token-cost-provenance";
import { PARENT_AGENT_EXTERNAL_ID } from "@repo/api/src/types/token-event-agent-owner";
import { Prisma } from "@repo/database";
import { TOKEN_EVENT_MODEL_MAX_BYTES } from "@repo/database/token-event-model-bytes";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { v7 as uuidv7 } from "uuid";
import { isAttributionEvidenceReadOnForOrganization } from "@/lib/attribution-evidence-policy-feature";
import { TokenEventTransportIdentityCollisionError } from "@/lib/desktop-agent-sessions-errors";
import { recordSessionAllocationInvalidation } from "./attribution/allocation-invalidation-sink";
import type { AgentSessionUpsertTx } from "./records";
import { SessionSyncMetric } from "./session-sync-metrics";
import { toTokenEventCostEvidence } from "./token-event-cost-evidence";
import {
  firstRowPerAvailableSourceIdentity,
  hasAvailableSourceIdentity,
  isEarlierVersionOfStored,
  mayBeEarlierVersionOfStored,
  readSourceIdentityCorrections,
  type SourceIdentityCorrection,
  shorterVersionsInPayload,
  storedIsAVersionOfIncomingSql,
  TOKEN_EVENT_WRITE_CHUNK_SIZE,
} from "./token-event-source-identity";

type TokenEvent = NonNullable<SyncedAgentSession["tokenEvents"]>[number];

export async function persistSessionTokenEvents(
  tx: AgentSessionUpsertTx,
  artifactId: string,
  organizationId: string,
  session: SyncedAgentSession,
  shouldUpdateMutableEvidence: boolean
): Promise<void> {
  const tokenEvents = withIndexableModels(
    dedupeTokenEvents(session.tokenEvents ?? []),
    organizationId,
    artifactId
  );
  if (tokenEvents.length === 0) {
    return;
  }

  const correctsOwners =
    isAttributionEvidenceReadOnForOrganization(organizationId);
  const storedOwners = new Map<string, string | null>();
  const skippedIds = new Set<string>();
  const earlierVersionIds = new Set<string>();
  let changedRows = 0;
  const byEventTime = [...tokenEvents].sort(
    (left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt)
  );
  const shorterVersions = shorterVersionsInPayload(tokenEvents);
  for (
    let start = 0;
    start < byEventTime.length;
    start += TOKEN_EVENT_WRITE_CHUNK_SIZE
  ) {
    const chunk = byEventTime.slice(
      start,
      start + TOKEN_EVENT_WRITE_CHUNK_SIZE
    );
    const { owners, inserted, skipped, earlierVersions } =
      await persistTokenEventChunk(
        tx,
        artifactId,
        organizationId,
        chunk,
        edgeTieCount(byEventTime, start, start + chunk.length),
        shorterVersions
      );
    changedRows += inserted;
    for (const [externalEventId, owner] of owners) {
      storedOwners.set(externalEventId, owner);
    }
    for (const externalEventId of skipped) {
      skippedIds.add(externalEventId);
    }
    for (const externalEventId of earlierVersions) {
      earlierVersionIds.add(externalEventId);
    }
  }

  if (shouldUpdateMutableEvidence) {
    const byId = tokenEvents.filter(
      (event) => !earlierVersionIds.has(event.externalEventId)
    );
    changedRows += await updateMutableEvidence(tx, {
      artifactId,
      organizationId,
      events: byId,
      storedOwners,
      correctsOwners,
    });
    if (skippedIds.size > 0) {
      const corrections = withoutCopiesSentBeforeStoredId(
        await readSourceIdentityCorrections(
          tx,
          artifactId,
          organizationId,
          tokenEvents.filter((event) => skippedIds.has(event.externalEventId))
        ),
        byId
      );
      changedRows += await updateMutableEvidence(tx, {
        artifactId,
        organizationId,
        events: corrections.map((correction) => correction.event),
        storedOwners: new Map(
          corrections.map((correction) => [
            correction.event.externalEventId,
            correction.storedOwner,
          ])
        ),
        correctsOwners,
      });
      changedRows += await updateGrownUsage(
        tx,
        artifactId,
        organizationId,
        corrections
          .filter((correction) => correction.grown)
          .map((correction) => correction.event)
      );
    }
  }
  if (changedRows > 0) {
    await recordSessionAllocationInvalidation({
      organizationId,
      sessionIds: [artifactId],
    });
  }
}

function dedupeTokenEvents(events: readonly TokenEvent[]): TokenEvent[] {
  const byTransportId = new Map<string, TokenEvent>();
  for (const event of events) {
    const previous = byTransportId.get(event.externalEventId);
    if (previous && !hasSameImmutableContent(previous, event)) {
      throw new TokenEventTransportIdentityCollisionError();
    }
    byTransportId.set(
      event.externalEventId,
      previous ? mergeMutableEvidence(previous, event) : event
    );
  }
  return [...byTransportId.values()];
}

function toInitialEvidence(event: TokenEvent) {
  const costEvidence = toTokenEventCostEvidence(event);
  return {
    ...costEvidence,
    ...(event.sourceIdentity === undefined
      ? {}
      : { sourceIdentity: event.sourceIdentity }),
  };
}

async function updateSourceIdentity(
  tx: AgentSessionUpsertTx,
  artifactId: string,
  organizationId: string,
  events: readonly TokenEvent[]
): Promise<number> {
  let changed = 0;
  for (
    let start = 0;
    start < events.length;
    start += TOKEN_EVENT_WRITE_CHUNK_SIZE
  ) {
    const chunk = events.slice(start, start + TOKEN_EVENT_WRITE_CHUNK_SIZE);
    const values = chunk
      .map((_, index) => {
        const base = index * 2 + 2;
        return `($${base}::text, $${base + 1}::jsonb)`;
      })
      .join(", ");
    const orgParam = chunk.length * 2 + 2;
    changed += await tx.$executeRawUnsafe(
      `UPDATE agent_session_token_events AS t
          SET source_identity = v.source_identity
         FROM (VALUES ${values}) AS v(external_event_id, source_identity)
        WHERE t.agent_session_id = $1::uuid
          AND t.external_event_id = v.external_event_id
          AND t.source_identity IS DISTINCT FROM v.source_identity
          AND EXISTS (
            SELECT 1 FROM artifacts
             WHERE artifacts.id = $1::uuid
               AND artifacts.organization_id = $${orgParam}::uuid
          )`,
      artifactId,
      ...chunk.flatMap((event) => [
        event.externalEventId,
        JSON.stringify(event.sourceIdentity),
      ]),
      organizationId
    );
  }
  return changed;
}

async function updateCostEvidence(
  tx: AgentSessionUpsertTx,
  artifactId: string,
  organizationId: string,
  events: readonly TokenEvent[]
): Promise<number> {
  let changed = 0;
  for (
    let start = 0;
    start < events.length;
    start += TOKEN_EVENT_WRITE_CHUNK_SIZE
  ) {
    const chunk = events.slice(start, start + TOKEN_EVENT_WRITE_CHUNK_SIZE);
    const values = chunk
      .map((_, index) => {
        const base = index * 7 + 2;
        return `($${base}::text, $${base + 1}::numeric, $${base + 2}::text, $${base + 3}::text, $${base + 4}::numeric, $${base + 5}::numeric, $${base + 6}::boolean)`;
      })
      .join(", ");
    const orgParam = chunk.length * 7 + 2;
    changed += await tx.$executeRawUnsafe(
      `UPDATE agent_session_token_events AS t
          SET estimated_cost = CASE
                WHEN v.has_summary OR t.cost_completeness IS NULL THEN v.estimated_cost
                ELSE t.estimated_cost
              END,
              cost_completeness = CASE WHEN v.has_summary THEN v.cost_completeness ELSE t.cost_completeness END,
              cost_completeness_reason = CASE WHEN v.has_summary THEN v.cost_completeness_reason ELSE t.cost_completeness_reason END,
              subscription_equivalent_cost = CASE WHEN v.has_summary THEN v.subscription_equivalent_cost ELSE t.subscription_equivalent_cost END,
              api_estimated_cost = CASE WHEN v.has_summary THEN v.api_estimated_cost ELSE t.api_estimated_cost END
         FROM (VALUES ${values}) AS v(
           external_event_id,
           estimated_cost,
           cost_completeness,
           cost_completeness_reason,
           subscription_equivalent_cost,
           api_estimated_cost,
           has_summary
         )
        WHERE t.agent_session_id = $1::uuid
          AND t.external_event_id = v.external_event_id
          AND (
            (
              (v.has_summary OR t.cost_completeness IS NULL)
              AND t.estimated_cost IS DISTINCT FROM v.estimated_cost
            )
            OR (
              v.has_summary
              AND (
                t.cost_completeness IS DISTINCT FROM v.cost_completeness
                OR t.cost_completeness_reason IS DISTINCT FROM v.cost_completeness_reason
                OR t.subscription_equivalent_cost IS DISTINCT FROM v.subscription_equivalent_cost
                OR t.api_estimated_cost IS DISTINCT FROM v.api_estimated_cost
              )
            )
          )
          AND EXISTS (
            SELECT 1 FROM artifacts
             WHERE artifacts.id = $1::uuid
               AND artifacts.organization_id = $${orgParam}::uuid
          )`,
      artifactId,
      ...chunk.flatMap((event) => {
        const evidence = toTokenEventCostEvidence(event);
        return [
          event.externalEventId,
          evidence.estimatedCost,
          evidence.costCompleteness,
          evidence.costCompletenessReason,
          evidence.subscriptionEquivalentCost,
          evidence.apiEstimatedCost,
          event.costSummary !== undefined,
        ];
      }),
      organizationId
    );
  }
  return changed;
}

function hasSameImmutableContent(left: TokenEvent, right: TokenEvent): boolean {
  return (
    left.model === right.model &&
    left.inputTokens === right.inputTokens &&
    left.outputTokens === right.outputTokens &&
    left.cacheReadTokens === right.cacheReadTokens &&
    left.cacheWriteTokens === right.cacheWriteTokens &&
    new Date(left.createdAt).getTime() === new Date(right.createdAt).getTime()
  );
}

function mergeMutableEvidence(
  previous: TokenEvent,
  current: TokenEvent
): TokenEvent {
  return {
    ...current,
    ...(current.estimatedCostUsd === undefined &&
    previous.estimatedCostUsd !== undefined
      ? { estimatedCostUsd: previous.estimatedCostUsd }
      : {}),
    ...(current.sourceIdentity === undefined &&
    previous.sourceIdentity !== undefined
      ? { sourceIdentity: previous.sourceIdentity }
      : {}),
    ...(current.costSummary === undefined && previous.costSummary !== undefined
      ? { costSummary: previous.costSummary }
      : {}),
    ...(current.agentExternalId == null && previous.agentExternalId != null
      ? { agentExternalId: previous.agentExternalId }
      : {}),
  };
}

function ownerToStore(
  claim: string | null | undefined
): string | null | undefined {
  if (claim == null) {
    return;
  }
  return claim === PARENT_AGENT_EXTERNAL_ID ? null : claim;
}

async function updateAgentOwner(
  tx: AgentSessionUpsertTx,
  input: {
    artifactId: string;
    organizationId: string;
    events: readonly TokenEvent[];
    storedOwners: ReadonlyMap<string, string | null>;
  }
): Promise<number> {
  const changes = input.events.flatMap((event) => {
    const owner = ownerToStore(event.agentExternalId);
    const stored = input.storedOwners.get(event.externalEventId);
    return owner === undefined || stored === undefined || stored === owner
      ? []
      : [{ externalEventId: event.externalEventId, owner, stored }];
  });
  let changed = 0;
  for (
    let start = 0;
    start < changes.length;
    start += TOKEN_EVENT_WRITE_CHUNK_SIZE
  ) {
    const chunk = changes.slice(start, start + TOKEN_EVENT_WRITE_CHUNK_SIZE);
    const values = chunk
      .map((_, index) => {
        const base = index * 2 + 2;
        return `($${base}::text, $${base + 1}::text)`;
      })
      .join(", ");
    const orgParam = chunk.length * 2 + 2;
    changed += await tx.$executeRawUnsafe(
      `UPDATE agent_session_token_events AS t
          SET agent_external_id = v.agent_external_id
         FROM (VALUES ${values}) AS v(external_event_id, agent_external_id)
        WHERE t.agent_session_id = $1::uuid
          AND t.external_event_id = v.external_event_id
          AND t.agent_external_id IS DISTINCT FROM v.agent_external_id
          AND EXISTS (
            SELECT 1 FROM artifacts
             WHERE artifacts.id = $1::uuid
               AND artifacts.organization_id = $${orgParam}::uuid
          )`,
      input.artifactId,
      ...chunk.flatMap((change) => [change.externalEventId, change.owner]),
      input.organizationId
    );
  }
  if (changes.length > 0) {
    emitTelemetryMetric({
      metric: SessionSyncMetric.TokenEventAgentOwnerChanged,
      level: "info",
      status: "info",
      organizationId: input.organizationId,
      agentSessionId: input.artifactId,
      count: changes.length,
    });
  }
  return changed;
}

async function persistTokenEventChunk(
  tx: AgentSessionUpsertTx,
  artifactId: string,
  organizationId: string,
  chunk: readonly TokenEvent[],
  edgeTies: number,
  shorterVersions: ReadonlySet<string>
): Promise<{
  owners: Map<string, string | null>;
  inserted: number;
  skipped: string[];
  earlierVersions: string[];
}> {
  const owners = new Map<string, string | null>();
  const skipped: string[] = [];
  const earlierVersions: string[] = [];
  const [earliest] = chunk;
  const latest = chunk.at(-1);
  if (!(earliest && latest)) {
    return { owners, inserted: 0, skipped, earlierVersions };
  }
  const stored = await tx.agentSessionTokenEvent.findMany({
    where: {
      agentSessionId: artifactId,
      eventCreatedAt: {
        gte: new Date(earliest.createdAt),
        lte: new Date(latest.createdAt),
      },
      session: { artifact: { organizationId } },
    },
    orderBy: { eventCreatedAt: "asc" },
    take: chunk.length + edgeTies,
    select: STORED_TOKEN_EVENT_SELECT,
  });
  const byTransportId = new Map(
    stored.map((row) => [row.externalEventId, row])
  );
  const missing: TokenEvent[] = [];
  for (const event of chunk) {
    const row = byTransportId.get(event.externalEventId);
    if (row === undefined) {
      missing.push(event);
      continue;
    }
    acceptStoredRow(row, event, owners, earlierVersions);
  }
  if (missing.length === 0) {
    return { owners, inserted: 0, skipped, earlierVersions };
  }

  const inserted = await insertTokenEventsOncePerSource(
    tx,
    artifactId,
    missing
      .filter((event) => !shorterVersions.has(event.externalEventId))
      .map((event) => ({
        externalEventId: event.externalEventId,
        agentExternalId: ownerToStore(event.agentExternalId) ?? null,
        model: event.model,
        inputTokens: event.inputTokens,
        outputTokens: event.outputTokens,
        cacheReadTokens: event.cacheReadTokens,
        cacheWriteTokens: event.cacheWriteTokens,
        eventCreatedAt: new Date(event.createdAt),
        ...toInitialEvidence(event),
      }))
  );
  const persisted = await tx.agentSessionTokenEvent.findMany({
    where: {
      agentSessionId: artifactId,
      externalEventId: { in: missing.map((event) => event.externalEventId) },
      session: { artifact: { organizationId } },
    },
    select: STORED_TOKEN_EVENT_SELECT,
  });
  const persistedByTransportId = new Map(
    persisted.map((row) => [row.externalEventId, row])
  );
  for (const event of missing) {
    const row = persistedByTransportId.get(event.externalEventId);
    if (row === undefined) {
      if (hasAvailableSourceIdentity(event.sourceIdentity)) {
        skipped.push(event.externalEventId);
        continue;
      }
      throw new TokenEventTransportIdentityCollisionError();
    }
    acceptStoredRow(row, event, owners, earlierVersions);
  }
  if (skipped.length > 0) {
    emitTelemetryMetric({
      metric: SessionSyncMetric.TokenEventSourceDuplicateSkipped,
      level: "info",
      status: "info",
      organizationId,
      agentSessionId: artifactId,
      count: skipped.length,
    });
  }
  return { owners, inserted, skipped, earlierVersions };
}

function acceptStoredRow(
  row: StoredTokenEvent,
  event: TokenEvent,
  owners: Map<string, string | null>,
  earlierVersions: string[]
): void {
  const earlierVersion =
    isEarlierVersionOfStored(event, row.sourceIdentity) ||
    (!hasSameUsage(row, event) &&
      mayBeEarlierVersionOfStored(event, row.sourceIdentity));
  assertSameImmutableContent(row, event, earlierVersion);
  if (earlierVersion) {
    earlierVersions.push(event.externalEventId);
    return;
  }
  owners.set(event.externalEventId, row.agentExternalId);
}

function assertSameImmutableContent(
  stored: StoredTokenEvent,
  event: TokenEvent,
  earlierVersion: boolean
): void {
  if (
    stored.model !== event.model ||
    stored.eventCreatedAt.getTime() !== new Date(event.createdAt).getTime() ||
    !(earlierVersion || hasSameUsage(stored, event))
  ) {
    throw new TokenEventTransportIdentityCollisionError();
  }
}

function hasSameUsage(stored: StoredTokenEvent, event: TokenEvent): boolean {
  return (
    stored.inputTokens === BigInt(event.inputTokens) &&
    stored.outputTokens === BigInt(event.outputTokens) &&
    stored.cacheReadTokens === BigInt(event.cacheReadTokens) &&
    stored.cacheWriteTokens === BigInt(event.cacheWriteTokens)
  );
}

const STORED_TOKEN_EVENT_SELECT = {
  externalEventId: true,
  agentExternalId: true,
  model: true,
  inputTokens: true,
  outputTokens: true,
  cacheReadTokens: true,
  cacheWriteTokens: true,
  eventCreatedAt: true,
  sourceIdentity: true,
} as const;

type StoredTokenEvent = {
  externalEventId: string;
  agentExternalId: string | null;
  model: string;
  inputTokens: bigint;
  outputTokens: bigint;
  cacheReadTokens: bigint;
  cacheWriteTokens: bigint;
  eventCreatedAt: Date;
  sourceIdentity: unknown;
};

function edgeTieCount(
  byEventTime: readonly TokenEvent[],
  start: number,
  end: number
): number {
  const timeAt = (index: number) =>
    Date.parse(byEventTime[index]?.createdAt ?? "");
  const first = timeAt(start);
  const last = timeAt(end - 1);
  let ties = 0;
  for (let index = start - 1; timeAt(index) === first; index -= 1) {
    ties += 1;
  }
  for (let index = end; timeAt(index) === last; index += 1) {
    ties += 1;
  }
  return ties;
}

type TokenEventInsertRow = {
  externalEventId: string;
  agentExternalId: string | null;
  model: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  eventCreatedAt: Date;
  estimatedCost: number | null;
  costCompleteness: string | null;
  costCompletenessReason: string | null;
  subscriptionEquivalentCost: number | null;
  apiEstimatedCost: number | null;
  sourceIdentity?: TokenSourceIdentity;
};

/**
 * ISS-13933 AC-1: inserts the rows, except one whose session already stores
 * its available source identity, under any external id. Installed Desktops
 * re-send a subagent tail under new external ids, so the external-id key alone
 * stored those copies.
 *
 * A write-time guard rather than a unique index: the table already holds
 * millions of such copies (ISS-13933), which a unique index cannot be built
 * over, and an identity of up to 64 ids of 2048 characters exceeds a btree
 * entry. The guard is one statement, and this writer runs inside the ingest
 * slice, which holds the session's advisory locks
 * (`acquireSessionAdvisoryLocks`), so no concurrent insert can pass the same
 * check.
 *
 * A stored identity the incoming one extends is the same record too (Perrin
 * Upcott, 2026-11-10: "Also match grown ids"), and so, once ISS-13934 grows
 * stored identities, is one that extends the incoming identity
 * (`storedIsAVersionOfIncomingSql`). That match is narrowed to the event
 * time, which the `(agent_session_id, event_created_at)` index serves: on a
 * copy of the table at prod's 17,996,871 rows and planner statistics, a
 * first-id index (453 MB) saved about 50 ms per 500-row chunk at best
 * (median of four warm runs, ISS-13933).
 *
 * `ORDER BY incoming.id` stores the rows in the order `createMany` did: uuid
 * v7 ids are minted in row order, and a hash anti join can otherwise emit the
 * rows in any order.
 */
async function insertTokenEventsOncePerSource(
  tx: AgentSessionUpsertTx,
  artifactId: string,
  rows: readonly TokenEventInsertRow[]
): Promise<number> {
  const unique = firstRowPerAvailableSourceIdentity(rows).map((row) => ({
    probed: hasAvailableSourceIdentity(row.sourceIdentity),
    values: Prisma.sql`(
            ${uuidv7()}::uuid,
            ${artifactId}::uuid,
            ${row.externalEventId},
            ${row.agentExternalId},
            ${row.model},
            ${row.inputTokens}::bigint,
            ${row.outputTokens}::bigint,
            ${row.cacheReadTokens}::bigint,
            ${row.cacheWriteTokens}::bigint,
            ${row.estimatedCost}::numeric,
            ${row.costCompleteness},
            ${row.costCompletenessReason},
            ${row.subscriptionEquivalentCost}::numeric,
            ${row.apiEstimatedCost}::numeric,
            ${row.sourceIdentity === undefined ? null : JSON.stringify(row.sourceIdentity)}::jsonb,
            ${row.eventCreatedAt}::timestamp(3)
          )`,
  }));
  const unprobedRows = unique
    .filter((row) => !row.probed)
    .map((row) => row.values);
  const probedRows = unique
    .filter((row) => row.probed)
    .map((row) => row.values);
  const branches: Prisma.Sql[] = [];
  if (unprobedRows.length > 0) {
    branches.push(Prisma.sql`SELECT unprobed.*
      FROM (VALUES ${Prisma.join(unprobedRows)}) AS unprobed (
        id,
        agent_session_id,
        external_event_id,
        agent_external_id,
        model,
        input_tokens,
        output_tokens,
        cache_read_tokens,
        cache_write_tokens,
        estimated_cost,
        cost_completeness,
        cost_completeness_reason,
        subscription_equivalent_cost,
        api_estimated_cost,
        source_identity,
        event_created_at
      )`);
  }
  if (probedRows.length > 0) {
    branches.push(Prisma.sql`SELECT incoming.*
      FROM (VALUES ${Prisma.join(probedRows)}) AS incoming (
        id,
        agent_session_id,
        external_event_id,
        agent_external_id,
        model,
        input_tokens,
        output_tokens,
        cache_read_tokens,
        cache_write_tokens,
        estimated_cost,
        cost_completeness,
        cost_completeness_reason,
        subscription_equivalent_cost,
        api_estimated_cost,
        source_identity,
        event_created_at
      )
     WHERE NOT EXISTS (
       SELECT 1
         FROM agent_session_token_events AS stored
        WHERE stored.agent_session_id = ${artifactId}::uuid
          AND stored.source_identity = incoming.source_identity
          AND incoming.source_identity ->> 'availability' = ${TokenSourceIdentityAvailability.Available}
     )
       AND NOT EXISTS (
       SELECT 1
         FROM agent_session_token_events AS stored
        WHERE stored.agent_session_id = ${artifactId}::uuid
          AND ${storedIsAVersionOfIncomingSql()}
     )`);
  }
  if (branches.length === 0) {
    return 0;
  }
  return await tx.$executeRaw`
    INSERT INTO agent_session_token_events (
      id,
      agent_session_id,
      external_event_id,
      agent_external_id,
      model,
      input_tokens,
      output_tokens,
      cache_read_tokens,
      cache_write_tokens,
      estimated_cost,
      cost_completeness,
      cost_completeness_reason,
      subscription_equivalent_cost,
      api_estimated_cost,
      source_identity,
      event_created_at
    )
    SELECT incoming.*
      FROM (${Prisma.join(branches, " UNION ALL ")}) AS incoming
     ORDER BY incoming.id
    ON CONFLICT (agent_session_id, external_event_id) DO NOTHING
  `;
}

async function updateMutableEvidence(
  tx: AgentSessionUpsertTx,
  input: {
    artifactId: string;
    organizationId: string;
    events: readonly TokenEvent[];
    storedOwners: ReadonlyMap<string, string | null>;
    correctsOwners: boolean;
  }
): Promise<number> {
  const { artifactId, organizationId, events } = input;
  let changed = await updateSourceIdentity(
    tx,
    artifactId,
    organizationId,
    events.filter((event) => event.sourceIdentity !== undefined)
  );
  changed += await updateCostEvidence(
    tx,
    artifactId,
    organizationId,
    events.filter(carriesCostEvidence)
  );
  if (input.correctsOwners) {
    changed += await updateAgentOwner(tx, input);
  }
  return changed;
}

async function updateGrownUsage(
  tx: AgentSessionUpsertTx,
  artifactId: string,
  organizationId: string,
  events: readonly TokenEvent[]
): Promise<number> {
  let changed = 0;
  for (
    let start = 0;
    start < events.length;
    start += TOKEN_EVENT_WRITE_CHUNK_SIZE
  ) {
    const chunk = events.slice(start, start + TOKEN_EVENT_WRITE_CHUNK_SIZE);
    const values = chunk
      .map((_, index) => {
        const base = index * 10 + 2;
        return `($${base}::text, $${base + 1}::bigint, $${base + 2}::bigint, $${base + 3}::bigint, $${base + 4}::bigint, $${base + 5}::numeric, $${base + 6}::text, $${base + 7}::text, $${base + 8}::numeric, $${base + 9}::numeric)`;
      })
      .join(", ");
    const orgParam = chunk.length * 10 + 2;
    changed += await tx.$executeRawUnsafe(
      `UPDATE agent_session_token_events AS t
          SET input_tokens = v.input_tokens,
              output_tokens = v.output_tokens,
              cache_read_tokens = v.cache_read_tokens,
              cache_write_tokens = v.cache_write_tokens,
              estimated_cost = v.estimated_cost,
              cost_completeness = v.cost_completeness,
              cost_completeness_reason = v.cost_completeness_reason,
              subscription_equivalent_cost = v.subscription_equivalent_cost,
              api_estimated_cost = v.api_estimated_cost
         FROM (VALUES ${values}) AS v(
           external_event_id,
           input_tokens,
           output_tokens,
           cache_read_tokens,
           cache_write_tokens,
           estimated_cost,
           cost_completeness,
           cost_completeness_reason,
           subscription_equivalent_cost,
           api_estimated_cost
         )
        WHERE t.agent_session_id = $1::uuid
          AND t.external_event_id = v.external_event_id
          AND (t.input_tokens, t.output_tokens, t.cache_read_tokens, t.cache_write_tokens)
              IS DISTINCT FROM (v.input_tokens, v.output_tokens, v.cache_read_tokens, v.cache_write_tokens)
          AND EXISTS (
            SELECT 1 FROM artifacts
             WHERE artifacts.id = $1::uuid
               AND artifacts.organization_id = $${orgParam}::uuid
          )`,
      artifactId,
      ...chunk.flatMap((event) => {
        const evidence = toTokenEventCostEvidence(event);
        return [
          event.externalEventId,
          event.inputTokens,
          event.outputTokens,
          event.cacheReadTokens,
          event.cacheWriteTokens,
          evidence.estimatedCost,
          evidence.costCompleteness,
          evidence.costCompletenessReason,
          evidence.subscriptionEquivalentCost,
          evidence.apiEstimatedCost,
        ];
      }),
      organizationId
    );
  }
  return changed;
}

function carriesCostEvidence(event: TokenEvent): boolean {
  return (
    event.costSummary !== undefined || event.estimatedCostUsd !== undefined
  );
}

function withoutCopiesSentBeforeStoredId(
  corrections: readonly SourceIdentityCorrection[],
  byId: readonly TokenEvent[]
): SourceIdentityCorrection[] {
  const positions = new Map(
    byId.map((event, index) => [event.externalEventId, index])
  );
  const position = (externalEventId: string) =>
    positions.get(externalEventId) ?? -1;
  return corrections.filter(
    (correction) =>
      correction.grown ||
      position(correction.event.externalEventId) < position(correction.sentAs)
  );
}

function withIndexableModels(
  events: TokenEvent[],
  organizationId: string,
  artifactId: string
): TokenEvent[] {
  const kept = events.filter(
    (event) =>
      Buffer.byteLength(event.model, "utf8") <= TOKEN_EVENT_MODEL_MAX_BYTES
  );
  if (kept.length < events.length) {
    emitTelemetryMetric({
      metric: SessionSyncMetric.TokenEventModelTooLongDropped,
      level: "warn",
      status: "warn",
      organizationId,
      agentSessionId: artifactId,
      count: events.length - kept.length,
    });
  }
  return kept;
}
