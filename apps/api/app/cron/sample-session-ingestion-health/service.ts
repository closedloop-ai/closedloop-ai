import { withDb } from "@repo/database";
import { mapWithDbConcurrency } from "@/lib/db-fanout";
import {
  emitSessionIngestionActiveOrgs,
  emitSessionIngestionStaleness,
  emitSessionIngestionStalledOrgs,
} from "@/lib/observability/session-ingestion-metrics";
import { ACTIVE_ORGANIZATION_WHERE } from "./service/active-organization-where";

const MS_PER_HOUR = 60 * 60 * 1000;

export const SESSION_INGESTION_STALL_THRESHOLD_HOURS = 6;

export const SESSION_INGESTION_DORMANT_AFTER_HOURS = 24 * 7;

const MAX_ORG_STALENESS_SAMPLES = 100;

const ACTIVE_ORG_LOOKUP_ID_CHUNK_SIZE = 1000;

/**
 * ISS-4678 + ISS-4827: an org past the stall threshold is only genuinely STALLED
 * if a desktop recently ATTEMPTED to reach the cloud — a live fleet whose
 * session data is not landing (an all-foreign-chunk loop, a batch that times
 * out inside the ingest transaction). A batch with no sessions does not stamp
 * the attempt watermark (ISS-14953). If the
 * org's last ingest ATTEMPT
 * (`ComputeTarget.lastAgentSessionSyncAttemptAt`) also predates this window, no
 * desktop is even trying: this is a QUIET org (overnight/weekend gap, no new
 * sessions), NOT an ingestion outage, and counting it would page on ordinary
 * inactivity.
 *
 * ISS-4827 — WHY NOT THE HEARTBEAT. This window was originally applied to
 * `lastSeenAt`, the DEVICE HEARTBEAT. That was wrong: `lastSeenAt` is refreshed
 * by registration
 * (see COMPUTE_TARGET_STALE_MS in apps/api/app/compute-targets/service.ts) INDEPENDENTLY of any ingest attempt,
 * while `agent-session-sync-service.ts` sends nothing that counts as an attempt
 * when its queues are empty. A developer who left the desktop app open but did no agent
 * work for >6h therefore presented a fresh heartbeat next to an old ingest
 * watermark and PAGED. A recent heartbeat proves PRESENCE, not an
 * attempted-but-failed ingest — and because the heartbeat is aggregated org-wide,
 * one unrelated connected target could flip the whole org. The attempt watermark
 * is stamped only from the accepted-batch transaction, so it cannot be refreshed
 * by presence alone.
 *
 * Sized one stall-threshold wide so a fleet that attempted anytime within the
 * same window the stall detector considers "should have ingested by now" still
 * counts as attempting; the width is the grace for a fleet that went briefly
 * offline but is otherwise live.
 */
const SESSION_INGESTION_ACTIVITY_WINDOW_HOURS =
  SESSION_INGESTION_STALL_THRESHOLD_HOURS;

export type SessionIngestionHealthSummary = {
  orgsWithIngestHistory: number;

  activeOrgCount: number;

  stalledOrgCount: number;

  quietOrgCount: number;

  dormantOrgCount: number;

  neverIngestedTargetCount: number;

  stalenessSamplesEmitted: number;

  fleetPresentOrgCount: number;

  platformQuiet: boolean;
};

type OrgIngestionRow = {
  organizationId: string;
  lastIngestedAt: Date;
  stalenessMs: number;

  lastSeenAgoMs: number | null;

  lastAttemptAgoMs: number | null;
};

type OrgPresence = {
  lastSeenAt: Date | null;
  lastAttemptAt: Date | null;
};

type ClassifiedOrgIngestionRow = OrgIngestionRow & {
  classification: Extract<OrgIngestionClassification, "active" | "stalled">;
};

/**
 * Sample cloud session-ingestion health across every org and emit the
 * `session.ingestion.*` gauges (ISS-4543).
 *
 * SOURCE OF TRUTH — `ComputeTarget.lastAgentSessionSyncAt`. It is stamped with
 * the batch sync timestamp on every ACCEPTED session batch, so the per-org
 * maximum is "the last moment any of this org's desktops successfully landed
 * session data in the cloud" — exactly the quantity a freeze kills. Two
 * alternatives were rejected: `SessionDetail.sessionStartedAt` is a
 * harness-reported client clock and so cannot be trusted for a server-side
 * freshness window, and `SessionDetail.lastSyncedAt`, while server-assigned and
 * correct, lives on the hot, large session table with no index on that column —
 * a repeating full scan for a signal the small `compute_targets` table already
 * carries.
 *
 * NULL HANDLING — the column is nullable, and the query excludes NULLs from the
 * date window rather than substituting a fallback timestamp. A device that has
 * never synced has no ingest history to be stale against; treating NULL as a
 * very old timestamp would report every freshly-registered device as a stalled
 * org and drown the real signal. Those devices are counted separately into
 * `neverIngestedTargetCount` so the exclusion is visible rather than silent.
 *
 * Cloud-sentinel targets (`isCloudSentinel`) are synthetic per-org rows with no
 * device behind them; they can never sync, so they are excluded outright.
 *
 * STALLED vs QUIET (ISS-4678, corrected by ISS-4827) — an old
 * `lastAgentSessionSyncAt` alone is ambiguous: it is equally consistent with an
 * ingestion outage and with a healthy org that simply had no new sessions
 * overnight/on a weekend (the watermark only advances when session rows LAND,
 * and Desktop posts sessions only when they are queued). Classifying both as stalled
 * produced a recurring false page. ISS-4678 disambiguated with
 * `max(lastSeenAt)`, the device heartbeat — but that is a PRESENCE signal
 * refreshed by registration with
 * no ingest attempt behind it, so an idle-but-open desktop still paged, and
 * because the heartbeat is aggregated org-wide one unrelated connected target
 * could flip the whole org. ISS-4827 replaced it with
 * `max(lastAgentSessionSyncAttemptAt)`, the ATTEMPT watermark stamped inside
 * every accepted-batch transaction (including the zero-row batches the
 * landed-data watermark ignores). An org is STALLED only when a batch was
 * ACCEPTED recently and its data still did not land; one past the threshold with
 * no recent attempt is QUIET, reported separately and kept out of the page
 * signal. The heartbeat is still read, but only as the platform-reach signal
 * behind `fleetPresentOrgCount` / `platformQuiet` (ISS-4829).
 */
export async function sampleSessionIngestionHealth(
  now: Date
): Promise<SessionIngestionHealthSummary> {
  const { lastIngestByOrg, neverIngestedTargetCount } =
    await loadIngestSignals();

  const organizationIds = lastIngestByOrg.map((entry) => entry.organizationId);
  const [activeOrgIds, presenceByOrg] = await Promise.all([
    loadActiveOrgIds(organizationIds),
    loadPresenceByOrg(organizationIds),
  ]);

  const rows = buildOrgIngestionRows({
    lastIngestByOrg,
    now,
    activeOrgIds,
    presenceByOrg,
  });
  const summary = summarizeOrgIngestionRows(rows, neverIngestedTargetCount);

  // that: the desktop sync service sends nothing that moves the attempt
  // watermark when its queues are empty, so a genuine weekend has no attempt

  if (!summary.platformQuiet) {
    emitSessionIngestionActiveOrgs(
      summary.activeOrgCount,
      SESSION_INGESTION_STALL_THRESHOLD_HOURS,
      summary.quietOrgCount
    );
  }
  emitSessionIngestionStalledOrgs(
    summary.stalledOrgCount,
    SESSION_INGESTION_STALL_THRESHOLD_HOURS
  );

  return summary;
}

async function loadIngestSignals(): Promise<{
  lastIngestByOrg: Array<{ organizationId: string; lastIngestedAt: Date }>;
  neverIngestedTargetCount: number;
}> {
  const [grouped, neverIngestedTargetCount] = await withDb((db) =>
    Promise.all([
      db.computeTarget.groupBy({
        by: ["organizationId"],
        where: {
          isCloudSentinel: false,
          lastAgentSessionSyncAt: { not: null },
        },
        _max: { lastAgentSessionSyncAt: true },
      }),
      db.computeTarget.count({
        where: { isCloudSentinel: false, lastAgentSessionSyncAt: null },
      }),
    ])
  );

  const lastIngestByOrg: Array<{
    organizationId: string;
    lastIngestedAt: Date;
  }> = [];
  for (const group of grouped) {
    const lastIngestedAt = group._max.lastAgentSessionSyncAt;

    if (lastIngestedAt !== null) {
      lastIngestByOrg.push({
        organizationId: group.organizationId,
        lastIngestedAt,
      });
    }
  }

  return { lastIngestByOrg, neverIngestedTargetCount };
}

async function loadActiveOrgIds(
  organizationIds: string[]
): Promise<Set<string>> {
  if (organizationIds.length === 0) {
    return new Set();
  }

  const idChunks = chunkOrgIds(organizationIds);
  const chunkResults = await mapWithDbConcurrency(idChunks, (idChunk) =>
    withDb((db) =>
      db.organization.findMany({
        where: { ...ACTIVE_ORGANIZATION_WHERE, id: { in: idChunk } },
        select: { id: true },
      })
    )
  );

  const activeOrgIds = new Set<string>();
  for (const organizations of chunkResults) {
    for (const organization of organizations) {
      activeOrgIds.add(organization.id);
    }
  }

  return activeOrgIds;
}

async function loadPresenceByOrg(
  organizationIds: string[]
): Promise<Map<string, OrgPresence>> {
  if (organizationIds.length === 0) {
    return new Map();
  }

  const idChunks = chunkOrgIds(organizationIds);
  const chunkResults = await mapWithDbConcurrency(idChunks, (idChunk) =>
    withDb((db) =>
      db.computeTarget.groupBy({
        by: ["organizationId"],
        where: {
          isCloudSentinel: false,
          organizationId: { in: idChunk },
        },
        _max: { lastSeenAt: true, lastAgentSessionSyncAttemptAt: true },
      })
    )
  );

  const presenceByOrg = new Map<string, OrgPresence>();
  for (const grouped of chunkResults) {
    for (const group of grouped) {
      presenceByOrg.set(group.organizationId, {
        lastSeenAt: group._max.lastSeenAt,
        lastAttemptAt: group._max.lastAgentSessionSyncAttemptAt,
      });
    }
  }

  return presenceByOrg;
}

function buildOrgIngestionRows({
  lastIngestByOrg,
  now,
  activeOrgIds,
  presenceByOrg,
}: {
  lastIngestByOrg: Array<{ organizationId: string; lastIngestedAt: Date }>;
  now: Date;
  activeOrgIds: Set<string>;
  presenceByOrg: Map<string, OrgPresence>;
}): OrgIngestionRow[] {
  const rows: OrgIngestionRow[] = [];

  for (const entry of lastIngestByOrg) {
    if (!activeOrgIds.has(entry.organizationId)) {
      continue;
    }

    const presence = presenceByOrg.get(entry.organizationId);

    rows.push({
      organizationId: entry.organizationId,
      lastIngestedAt: entry.lastIngestedAt,

      stalenessMs: Math.max(0, now.getTime() - entry.lastIngestedAt.getTime()),

      lastSeenAgoMs: elapsedMsSince(presence?.lastSeenAt, now),
      lastAttemptAgoMs: elapsedMsSince(presence?.lastAttemptAt, now),
    });
  }

  return rows;
}

function summarizeOrgIngestionRows(
  rows: OrgIngestionRow[],
  neverIngestedTargetCount: number
): SessionIngestionHealthSummary {
  const stallThresholdMs =
    SESSION_INGESTION_STALL_THRESHOLD_HOURS * MS_PER_HOUR;
  const dormantThresholdMs =
    SESSION_INGESTION_DORMANT_AFTER_HOURS * MS_PER_HOUR;
  const activityWindowMs =
    SESSION_INGESTION_ACTIVITY_WINDOW_HOURS * MS_PER_HOUR;

  const counts = { active: 0, stalled: 0, quiet: 0, dormant: 0 };
  let fleetPresentOrgCount = 0;

  const reportableRows: ClassifiedOrgIngestionRow[] = [];

  for (const row of rows) {
    const classification = classifyOrgIngestionRow(row, {
      stallThresholdMs,
      dormantThresholdMs,
      activityWindowMs,
    });
    counts[classification]++;

    if (row.lastSeenAgoMs !== null && row.lastSeenAgoMs <= activityWindowMs) {
      fleetPresentOrgCount++;
    }
    if (classification === "active" || classification === "stalled") {
      reportableRows.push({ ...row, classification });
    }
  }

  const stalenessSamplesEmitted = emitBoundedStalenessSamples(reportableRows);

  return {
    orgsWithIngestHistory: rows.length,
    activeOrgCount: counts.active,
    stalledOrgCount: counts.stalled,
    quietOrgCount: counts.quiet,
    dormantOrgCount: counts.dormant,
    neverIngestedTargetCount,
    stalenessSamplesEmitted,
    fleetPresentOrgCount,

    platformQuiet:
      counts.active === 0 &&
      counts.stalled === 0 &&
      counts.quiet > 0 &&
      fleetPresentOrgCount > 0,
  };
}

type OrgIngestionClassification = "active" | "stalled" | "quiet" | "dormant";

/**
 * ISS-4678 / ISS-4827 / ISS-4831: classify one org's ingest age.
 *
 * The order of the checks IS the contract:
 *
 * 1. Inside the freshness window → ACTIVE. Nothing else matters.
 * 2. ISS-4827 — a recent ingest ATTEMPT (`lastAttemptAgoMs` inside the activity
 *    window) with a stale ingest watermark → STALLED. A desktop reached the
 *    cloud but no session rows landed: an all-foreign-chunk loop, or a batch
 *    that was accepted and then failed
 *    inside its transaction (an `AGENT_SESSION_UPSERT_TX_TIMEOUT_MS` timeout on
 *    a large batch — `stampIngestAttemptAfterFailedBatch` records the attempt
 *    from outside the rolled-back transaction so that case reaches this branch).
 *    This deliberately keys off the attempt watermark and NOT `lastSeenAgoMs`:
 *    the device heartbeat is refreshed by registration
 *    with no ingest attempt behind them, so an idle-but-open desktop
 *    presented a fresh heartbeat next to an old ingest watermark and paged.
 *    Presence is not an attempt.
 * 3. ISS-4831 — the attempt check runs BEFORE the dormant cutoff, so a customer
 *    returning after 7+ days whose fleet immediately hits a real ingest failure
 *    RE-ENTERS the monitored population instead of being short-circuited to
 *    dormant on a watermark that is old precisely because they were away. The
 *    dormant branch used to win first, which excluded exactly the org whose
 *    first day back is broken. It is safe to promote the attempt check above it
 *    only because the check is now attempt-based: doing this with the heartbeat
 *    would have re-admitted every idle-but-open desktop as a false page.
 * 4. Otherwise the ingest age decides: past the dormant cutoff → DORMANT (a
 *    trial that ended, a churned customer, an abandoned demo org — not attempting
 *    and long gone), else QUIET (a weekend/overnight gap in a live org).
 *
 * A null `lastAttemptAgoMs` — no accepted batch on record, including the
 * pre-backfill migration window — is treated as "not attempting": the classifier
 * only pages on POSITIVE evidence of an attempting-but-failing fleet, so a
 * missing signal degrades to the non-paging side.
 *
 * KNOWN LIMIT OF THE ATTEMPT SIGNAL (review, PR #4256). The attempt watermark
 * advances only on a batch the server ACCEPTED, so its absence is not evidence
 * that nothing was trying. Two failure classes therefore never reach the STALLED
 * branch, and fall to QUIET at the same instant the org stops being ACTIVE:
 *
 *   • refused BEFORE acceptance — auth, validation. Nothing server-side
 *     attributes those to a compute target either, so they are an API
 *     error-rate signal rather than an ingestion-freshness one.
 *   • failed before the request reached the ingest service — a 5xx from an
 *     infrastructure fault or a broken route. Nothing server-side attributes
 *     those to a compute target, so no per-target watermark can carry them;
 *     they are an API error-rate signal, not an ingestion-freshness one.
 *
 * This is narrower than the ISS-4678 heartbeat rule, which counted any org with
 * a checked-in device as stalled. That breadth is exactly what made it page
 * every weekend on idle-but-open desktops, and it was never real coverage: a
 * heartbeat proves a device is powered on, not that ingest works. The trade is
 * deliberate — page only on positive evidence of an attempting-but-failing
 * fleet, and let the two classes above be caught by the faster, more specific
 * signals named next to them. `stampIngestSyncWatermark` carries the same list.
 */
function classifyOrgIngestionRow(
  row: OrgIngestionRow,
  thresholds: {
    stallThresholdMs: number;
    dormantThresholdMs: number;
    activityWindowMs: number;
  }
): OrgIngestionClassification {
  if (row.stalenessMs <= thresholds.stallThresholdMs) {
    return "active";
  }

  const recentlyAttempting =
    row.lastAttemptAgoMs !== null &&
    row.lastAttemptAgoMs <= thresholds.activityWindowMs;
  if (recentlyAttempting) {
    return "stalled";
  }

  if (row.stalenessMs > thresholds.dormantThresholdMs) {
    return "dormant";
  }
  return "quiet";
}

const STALENESS_SAMPLE_RANK: Record<
  ClassifiedOrgIngestionRow["classification"],
  number
> = {
  stalled: 0,
  active: 1,
};

function emitBoundedStalenessSamples(
  rows: ClassifiedOrgIngestionRow[]
): number {
  const sampled = selectTopSamples(rows, MAX_ORG_STALENESS_SAMPLES);

  for (const row of sampled) {
    emitSessionIngestionStaleness(row.organizationId, row.stalenessMs);
  }

  return sampled.length;
}

function chunkOrgIds(organizationIds: string[]): string[][] {
  const chunks: string[][] = [];
  for (
    let start = 0;
    start < organizationIds.length;
    start += ACTIVE_ORG_LOOKUP_ID_CHUNK_SIZE
  ) {
    chunks.push(
      organizationIds.slice(start, start + ACTIVE_ORG_LOOKUP_ID_CHUNK_SIZE)
    );
  }
  return chunks;
}

type RankedSampleRow = {
  ordinal: number;
  row: ClassifiedOrgIngestionRow;
};

function compareSampleRows(
  left: RankedSampleRow,
  right: RankedSampleRow
): number {
  const rankDelta =
    STALENESS_SAMPLE_RANK[left.row.classification] -
    STALENESS_SAMPLE_RANK[right.row.classification];
  if (rankDelta !== 0) {
    return rankDelta;
  }
  const stalenessDelta = right.row.stalenessMs - left.row.stalenessMs;
  if (stalenessDelta !== 0) {
    return stalenessDelta;
  }
  return left.ordinal - right.ordinal;
}

function selectTopSamples(
  rows: ClassifiedOrgIngestionRow[],
  limit: number
): ClassifiedOrgIngestionRow[] {
  if (limit <= 0) {
    return [];
  }

  const heap = new SampleRowMaxHeap(limit);
  for (let ordinal = 0; ordinal < rows.length; ordinal++) {
    heap.offer({ ordinal, row: rows[ordinal] });
  }
  return heap.drainInOrder().map((entry) => entry.row);
}

class SampleRowMaxHeap {
  private readonly capacity: number;
  private readonly items: RankedSampleRow[] = [];

  constructor(capacity: number) {
    this.capacity = capacity;
  }

  offer(entry: RankedSampleRow): void {
    if (this.items.length < this.capacity) {
      this.items.push(entry);
      this.siftUp(this.items.length - 1);
      return;
    }

    if (compareSampleRows(entry, this.items[0]) < 0) {
      this.items[0] = entry;
      this.siftDown(0);
    }
  }

  drainInOrder(): RankedSampleRow[] {
    return [...this.items].sort(compareSampleRows);
  }

  private siftUp(startIndex: number): void {
    let index = startIndex;
    while (index > 0) {
      const parent = Math.floor((index - 1) / 2);

      if (compareSampleRows(this.items[index], this.items[parent]) >= 0) {
        break;
      }
      this.swap(index, parent);
      index = parent;
    }
  }

  private siftDown(startIndex: number): void {
    let index = startIndex;
    const size = this.items.length;
    for (;;) {
      const left = 2 * index + 1;
      const right = left + 1;
      let worst = index;
      if (
        left < size &&
        compareSampleRows(this.items[left], this.items[worst]) > 0
      ) {
        worst = left;
      }
      if (
        right < size &&
        compareSampleRows(this.items[right], this.items[worst]) > 0
      ) {
        worst = right;
      }
      if (worst === index) {
        break;
      }
      this.swap(index, worst);
      index = worst;
    }
  }

  private swap(left: number, right: number): void {
    const temp = this.items[left];
    this.items[left] = this.items[right];
    this.items[right] = temp;
  }
}

function elapsedMsSince(
  timestamp: Date | null | undefined,
  now: Date
): number | null {
  if (timestamp === null || timestamp === undefined) {
    return null;
  }
  return Math.max(0, now.getTime() - timestamp.getTime());
}
