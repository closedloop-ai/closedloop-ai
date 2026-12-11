import { AUTONOMY_FORMULA_VERSION } from "@repo/lib/session-trace/autonomy";
import { parseComponentDeadLetterRecords } from "../agent-sync/agent-component-dead-letter-persistence.js";
import {
  AGENT_SESSION_SYNC_SOURCE_KIND,
  NO_SYNC_CONTRACT_CAPABILITIES,
  type PersistedSyncState,
  parsePersistedObservedIds,
  type SyncContractCapabilities,
} from "../agent-sync/agent-session-sync-source.js";
import { emptySyncStateCursor } from "../agent-sync/sync-cursor-state-source.js";
import { buildLaneRunSourceKey } from "../agent-sync/sync-lane-run-key.js";
import { effectiveDataRevision } from "../collectors/engine/effective-data-revision.js";
import type { DesktopPrisma } from "./prisma-client.js";
import {
  hasLaneRunRecord,
  laneRunFieldsFromRow,
  SYNC_STATE_LANE_RUN_SELECT,
} from "./sync-lane-run-row.js";
import {
  sqliteRependDeadLetteredForFormulaRewalk,
  sqliteRependSessionDeadLetters,
  sqliteSelectDeadLetteredSessionIds,
  sqliteSelectRedrivableSessionDeadLetters,
} from "./sync-outbox-store.js";

/**
 * ISS-5086: bump when a prior desktop build could have advanced the durable
 * session cursor past locally-present rows, OR (ISS-4569) when a payload field's
 * meaning changed such that already-synced rows hold a value this build would now
 * compute differently. A stale or absent stamp clears the watermark once, causing
 * the normal crash-safe full re-walk to reconcile every local session through the
 * idempotent cloud upsert lane.
 *
 * Revision 2 (ISS-4569): `activeAgent`/`waitingUser` now emit `"0s"` for a
 * MEASURED zero, where every prior build sent `null`. Nothing else in this PR
 * schedules a reimport, so without the bump the corrected value would only ever
 * reach rows that happen to change again — every unchanged terminal session
 * already synced behind the watermark would keep its `null` in the cloud forever.
 *
 * Revision 3 (ISS-5999): `ActivityBucket` now carries the producer's own bin
 * bounds (`binStartMs`/`binEndMs`), where every prior build emitted priced bins
 * with no clock on them. The reader refuses to project a bounds-less strip onto
 * a wall-clock axis rather than fabricate one, so the field's absence is now
 * load-bearing. Selection is a keyset walk over `sessions.updated_at`, so every
 * session already behind the watermark would keep its bounds-less buckets
 * permanently — rendering as an ordinal strip with no scale toggle and no
 * scrubber — because nothing else re-pushes those rows (FEA-3659 made the
 * durable cursor survive `DATA_REVISION` bumps, and ISS-5135 retired the heal
 * that used to cover this).
 *
 * Revision 4 (ISS-5850): `SessionSpan` now carries the absolute extent the
 * activity bins tile (`startMs`/`endMs`), where every prior build emitted only
 * the anchor-less clock offsets. Same shape of load-bearing absence as revision
 * 3: without the extent the reader cannot separate an interval the collector
 * never measured from one it observed as quiet, so it must report the extent as
 * unknown and withhold the disclosure entirely. Every session already behind the
 * keyset watermark would keep its anchor-less span permanently, so the corrected
 * value would never reach the rows that most need it — the long, sparse sessions
 * where the measured extent covers least of the rendered window.
 *
 * The span-extent rung is negotiated, not assumed (#5921 review, whitlockk). Desktop
 * and API deploy independently, so a desktop carrying this build will meet an
 * API whose `sessionSpanSchema` predates `startMs`/`endMs`. That schema is a
 * non-strict `z.object`, so it strips the pair and answers a normal ack — the
 * replay burns, the rows dequeue, and stamping an extent-capable version here
 * would record as delivered a field the peer discarded. Nothing re-pushes those
 * rows afterwards (the keyset walk is driven by `sessions.updated_at`), so they
 * would stay bounds-less forever, and the cursor would say the work was done. See
 * {@link resolveAgentSessionSyncIntegrityVersion}: what the lane stamps is the
 * highest contract the SERVER acknowledged, so the replay stays owed until a
 * server that stores the extent answers for it.
 *
 * Revision 5 (ISS-8001): cloud first-sync Branch materialization now preserves
 * full branch-ref evidence in a durable retry table when repository/default
 * authority is not available yet. Rows already synced by older builds may have
 * advanced the cursor after the cloud kept only identity/cause metadata, which
 * is intentionally insufficient for Product-visible Branch links. One replay of
 * retained SQLite sessions re-sends the original method/relation/participation
 * evidence through the idempotent cloud ingest path.
 *
 * Revision 5 must be distinct from revision 4: mainline desktops may already
 * have stamped 4 for the span-extent contract, and those cursors still need the
 * ISS-8001 replay.
 *
 * Revision 6 (ISS-7896): session `metadata` now carries `humanTurnTimestamps`,
 * derived from the FULL local `messages` array, because both sync lanes cap
 * `$.messages` at 100 and the cloud activity heatmap's HUMAN half counted only
 * that capped head (42 turns against the desktop oracle's 109 over the golden
 * corpus). The key is derived at PAYLOAD-BUILD time, and re-deriving a payload
 * does not touch `sessions.updated_at`, so without this bump every session
 * already behind the keyset watermark would never carry it — the correction
 * would reach only sessions that happen to change afterwards, and miss exactly
 * the long, high-turn sessions where the 100-cap bites hardest.
 *
 * Gated on the human-turn rung of {@link resolveAgentSessionSyncIntegrityVersion}
 * for the same reason revision 4 is gated on the span extent, and the failure
 * mode here is worse than a dropped field. An API that predates this contract
 * does not reject the key: its persist boundary caps the unrecognized array at
 * the generic `MAX_METADATA_ARRAY_ITEMS` (100) and answers a normal ack. The
 * cloud reader treats a present array as AUTHORITATIVE, so once that API
 * deploys, the truncated copy WINS over the `$.messages` fallback and the
 * session reports 100 human turns forever. Withholding the stamp keeps the
 * replay owed until an API that stores the whole array answers for it, so a
 * release that ships Desktop before the API self-corrects rather than silently
 * under-reporting.
 *
 * Revision 7 (ISS-9864): session `metadata` now also carries
 * `agentTurnTimestamps`, derived from the FULL local `messages` array for a
 * session that synced no token events — the population the cloud heatmap's
 * legacy Agent arm serves, which read only the capped `$.messages` head.
 * Same mechanism, same reasons, same gating as revision 6: the key is derived
 * at payload-build time, nothing re-pushes an unchanged session, and an API
 * that predates the contract stores a capped copy the reader would take as
 * authoritative. The stamp is gated on the agent-turn rung of
 * {@link resolveAgentSessionSyncIntegrityVersion}.
 *
 * Revision 8 (ISS-12552): token events carry their owning agent and sessions
 * carry operation evidence, both only to a server that advertised
 * `agentSessionSyncTokenEventOwner`. An older API is sent neither owners (they
 * are stripped, since it rejects an owner it did not store) nor evidence it
 * keeps (its non-strict schema drops the key), and acks normally; nothing
 * re-pushes an unchanged session, so both would stay missing after the API
 * upgrades. Same mechanism and gating as revisions 6 and 7, on the owner rung.
 *
 * Revision 9 (ISS-14597): the producer stopped cutting a session's
 * `artifactRefs` at 100. Nothing re-pushes an unchanged session, so a session
 * acked with its refs cut would keep the cut set. Stamped on the owner rung,
 * which every current server reaches.
 */
export const AGENT_SESSION_SYNC_INTEGRITY_VERSION = 9 as const;

export const AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_TOKEN_EVENT_OWNER =
  7 as const;

export const AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_AGENT_TURN_TIMESTAMPS =
  6 as const;

export const AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_HUMAN_TURN_TIMESTAMPS =
  5 as const;

export const AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_SPAN_EXTENT =
  3 as const;

export async function sqliteLoadSyncState(
  prisma: DesktopPrisma,
  sourceKey: string,
  contract: SyncContractCapabilities = NO_SYNC_CONTRACT_CAPABILITIES
): Promise<PersistedSyncState | null> {
  const { row, laneRun } = await readCursorAndLaneRunRows(prisma, sourceKey);
  if (!row) {
    return hasLaneRunRecord(laneRun)
      ? { ...emptySyncStateCursor(), ...laneRun }
      : null;
  }
  const deadLetteredIds = parsePersistedObservedIds(row.deadLetteredIds);
  const requiresFullRewalk =
    autonomyFormulaCursorIsStale(sourceKey, row.autonomyFormulaVersion) ||
    sessionSyncIntegrityCursorIsStale(
      sourceKey,
      row.syncIntegrityVersion,
      contract
    );
  if (requiresFullRewalk) {
    await sqliteRependDeadLetteredForFormulaRewalk(prisma, sourceKey);
    return {
      ...emptySyncStateCursor(),

      ...laneRun,
    };
  }

  const {
    records: deadLetterAttempts,
    droppedCount: deadLetterAttemptsDropped,
  } = parseComponentDeadLetterRecords(row.deadLetterAttempts);
  return {
    observedTopUpdatedAt: row.observedTopUpdatedAt ?? null,
    observedIdsAtTopUpdatedAt: parsePersistedObservedIds(
      row.observedIdsAtTopUpdatedAt
    ),

    deadLetteredIds: await redriveSessionDeadLettersOnLoad(
      prisma,
      sourceKey,
      deadLetteredIds
    ),

    ...(deadLetterAttempts.length > 0 ? { deadLetterAttempts } : {}),

    ...(deadLetterAttemptsDropped > 0 ? { deadLetterAttemptsDropped } : {}),

    ...laneRun,
  };
}

export function syncStateContractStamps(
  contract: SyncContractCapabilities = NO_SYNC_CONTRACT_CAPABILITIES
) {
  return {
    dataRevision: effectiveDataRevision(),
    autonomyFormulaVersion: AUTONOMY_FORMULA_VERSION,
    syncIntegrityVersion: resolveAgentSessionSyncIntegrityVersion(contract),
  };
}

export async function sqliteAdvanceSyncState(
  prisma: DesktopPrisma,
  sourceKey: string,
  state: PersistedSyncState,
  contract: SyncContractCapabilities = NO_SYNC_CONTRACT_CAPABILITIES
): Promise<void> {
  const updatedAt = new Date().toISOString();
  await prisma.write((client) =>
    client.syncState.upsert({
      where: { sourceKey },
      create: {
        sourceKey,
        observedTopUpdatedAt: state.observedTopUpdatedAt,
        observedIdsAtTopUpdatedAt: state.observedIdsAtTopUpdatedAt,
        deadLetteredIds: state.deadLetteredIds,

        deadLetterAttempts: state.deadLetterAttempts,

        ...syncStateContractStamps(contract),
        updatedAt,
      },

      update: {
        observedTopUpdatedAt: state.observedTopUpdatedAt,
        observedIdsAtTopUpdatedAt: state.observedIdsAtTopUpdatedAt,
        deadLetteredIds: state.deadLetteredIds,
        deadLetterAttempts: state.deadLetterAttempts,
        ...syncStateContractStamps(contract),
        updatedAt,
      },
      select: { sourceKey: true },
    })
  );
}

export function autonomyFormulaCursorIsStale(
  sourceKey: string,
  storedVersion: number | null
): boolean {
  if (!sourceKey.startsWith(`${AGENT_SESSION_SYNC_SOURCE_KIND}:`)) {
    return false;
  }
  return storedVersion !== AUTONOMY_FORMULA_VERSION;
}

export function sessionSyncIntegrityCursorIsStale(
  sourceKey: string,
  storedVersion: number | null,
  contract: SyncContractCapabilities = NO_SYNC_CONTRACT_CAPABILITIES
): boolean {
  if (!sourceKey.startsWith(`${AGENT_SESSION_SYNC_SOURCE_KIND}:`)) {
    return false;
  }
  if (storedVersion === null) {
    return true;
  }
  return storedVersion < resolveAgentSessionSyncIntegrityVersion(contract);
}

type SyncStateCursorColumn =
  | "observedTopUpdatedAt"
  | "observedIdsAtTopUpdatedAt"
  | "deadLetteredIds"
  | "deadLetterAttempts"
  | "autonomyFormulaVersion"
  | "syncIntegrityVersion";

const SYNC_STATE_CURSOR_SELECT = {
  observedTopUpdatedAt: true,
  observedIdsAtTopUpdatedAt: true,
  deadLetteredIds: true,
  deadLetterAttempts: true,
  autonomyFormulaVersion: true,
  syncIntegrityVersion: true,
} as const satisfies Record<SyncStateCursorColumn, true>;

export function resolveAgentSessionSyncIntegrityVersion(
  contract: SyncContractCapabilities
): number {
  if (!contract.spanExtent) {
    return AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_SPAN_EXTENT;
  }
  if (!contract.humanTurnTimestamps) {
    return AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_HUMAN_TURN_TIMESTAMPS;
  }
  if (!contract.agentTurnTimestamps) {
    return AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_AGENT_TURN_TIMESTAMPS;
  }
  return contract.tokenEventOwner
    ? AGENT_SESSION_SYNC_INTEGRITY_VERSION
    : AGENT_SESSION_SYNC_INTEGRITY_VERSION_WITHOUT_TOKEN_EVENT_OWNER;
}

async function redriveSessionDeadLettersOnLoad(
  prisma: DesktopPrisma,
  sourceKey: string,
  cursorDeadLetteredIds: string[]
): Promise<string[]> {
  if (!sourceKey.startsWith(`${AGENT_SESSION_SYNC_SOURCE_KIND}:`)) {
    return cursorDeadLetteredIds;
  }
  const redrivableIds = await sqliteSelectRedrivableSessionDeadLetters(
    prisma,
    sourceKey
  );
  const redrivenSet = new Set(redrivableIds);

  const stillDeadLettered = await sqliteSelectDeadLetteredSessionIds(
    prisma,
    sourceKey,
    cursorDeadLetteredIds
  );
  const remaining = cursorDeadLetteredIds.filter(
    (id) => !redrivenSet.has(id) && stillDeadLettered.has(id)
  );
  if (remaining.length !== cursorDeadLetteredIds.length) {
    const updatedAt = new Date().toISOString();
    await prisma.write((client) =>
      client.syncState.update({
        where: { sourceKey },
        data: { deadLetteredIds: remaining, updatedAt },
      })
    );
  }
  if (redrivableIds.length > 0) {
    await sqliteRependSessionDeadLetters(prisma, sourceKey, redrivableIds);
  }
  return remaining;
}

export type SyncStateContractStamps = ReturnType<
  typeof syncStateContractStamps
>;

async function readCursorAndLaneRunRows(
  prisma: DesktopPrisma,
  sourceKey: string
) {
  const laneRunKey = buildLaneRunSourceKey(sourceKey);
  if (laneRunKey === sourceKey) {
    const row = await prisma.client.syncState.findUnique({
      where: { sourceKey },
      select: { ...SYNC_STATE_CURSOR_SELECT, ...SYNC_STATE_LANE_RUN_SELECT },
    });
    return { row, laneRun: laneRunFieldsFromRow(row) };
  }
  const [row, laneRunRow] = await Promise.all([
    prisma.client.syncState.findUnique({
      where: { sourceKey },
      select: SYNC_STATE_CURSOR_SELECT,
    }),
    prisma.client.syncState.findUnique({
      where: { sourceKey: laneRunKey },
      select: SYNC_STATE_LANE_RUN_SELECT,
    }),
  ]);
  return { row, laneRun: laneRunFieldsFromRow(laneRunRow) };
}
