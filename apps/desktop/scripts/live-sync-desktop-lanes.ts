/**
 * @file live-sync-desktop-lanes.ts
 * @description Desktop's sync-lane composition over a rehearsal store, without
 * Electron, and the drain loop that runs it until the outboxes are empty.
 * `live-sync-harness.ts` drives it against a real API (ISS-9166); the daemon
 * parity check (ISS-13459) drives it against a stub cloud beside the daemon's
 * own composition, so both read one copy of Desktop's wiring.
 */

import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { inProcessAgentSessionPayloadPreparer } from "../src/main/agent-sync/agent-session-payload-preparation.js";
import type { AgentSessionSyncCapabilities } from "../src/main/agent-sync/agent-session-sync-capabilities.js";
import {
  createDesktopSyncLanes,
  type DesktopSyncLanes,
} from "../src/main/agent-sync/desktop-sync-lane-composition.js";
import { buildDesktopSyncLaneDeps } from "../src/main/agent-sync/desktop-sync-lane-deps.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import type { SyncBurndownReporter } from "../src/main/sync/sync-burndown-reporter.js";
import type { DesktopOtelRuntime } from "../src/main/telemetry/app-otel-runtime.js";
import { SyncObservabilityTier } from "../src/shared/contracts.js";
import type { SyncBurndownSnapshot } from "../src/shared/sync-burndown-contract.js";
import {
  allHarnessLanesDrained,
  HARNESS_DRIVES_LANE,
  type LiveSyncLaneRemainder,
} from "./live-sync-harness-report.js";

/** How long to wait between drain probes. Short: the lanes are event-driven. */
const DRAIN_POLL_INTERVAL_MS = 250;

export type StoreOwnerIdentity = { userId: string; organizationId: string };

export type HarnessBurndownSlot = { snapshot: SyncBurndownSnapshot | null };

/**
 * The owner identity the store's sessions already carry, read FROM the store.
 *
 * Not the `REHEARSAL_OWNER_*` constants: the lane skips a session whose owner
 * pair does not match the signed-in identity, so a second spelling of those ids
 * here would not fail loudly — it would silently sync nothing and report a
 * drained, empty, green run.
 */
export async function readStoreOwnerIdentity(
  db: SqliteAgentDatabase
): Promise<StoreOwnerIdentity> {
  const rows = await db.prisma.read((reader) =>
    reader.$queryRawUnsafe<{ user_id: string; organization_id: string }[]>(
      "SELECT user_id, organization_id FROM sessions WHERE user_id IS NOT NULL AND organization_id IS NOT NULL LIMIT 1"
    )
  );
  const row = rows[0];
  if (!row) {
    throw new Error(
      "no session in the store carries an owner identity, so the lane would treat every row as foreign and sync nothing. Rebuild the store with rehearsal-build-store.ts, which claims one."
    );
  }
  return { userId: row.user_id, organizationId: row.organization_id };
}

/**
 * Desktop's lanes, through the production assembly — `buildDesktopSyncLaneDeps`
 * into `createDesktopSyncLanes` — with the four Electron-bearing collaborators
 * `app.ts` passes supplied as the narrow ports that module declares.
 */
export function composeHarnessDesktopLanes(input: {
  db: SqliteAgentDatabase;
  identity: StoreOwnerIdentity;
  apiOrigin: string;
  /** The Bearer every lane sends: a session token or an `sk_live_` key. */
  bearer: string;
  computeTargetId: string;
  serverCapabilities: AgentSessionSyncCapabilities;
  appOtelRuntime: DesktopOtelRuntime;
  burndown: HarnessBurndownSlot;
}): DesktopSyncLanes {
  const { db, identity, bearer, computeTargetId, burndown } = input;
  return createDesktopSyncLanes(
    buildDesktopSyncLaneDeps({
      desktopSessionManager: {
        // `withAnyAuth` routes a `Bearer sk_live_*` to API-key auth, so the
        // seeded key stands in for the first-party Desktop session token
        // without the harness needing a Clerk sign-in.
        getAccessToken: () => Promise.resolve(bearer),
        // Authenticated for the whole run under one key, so one account
        // generation, as `DesktopSessionManager.getAccountAdmission` reports it.
        getAccountAdmission: () => ({ ...identity, generation: 0 }),
        getIdentity: () => identity,
        invalidateAccessToken: () => undefined,
      },
      settings: {
        getApiOrigin: () => input.apiOrigin,
        hasSyncObservabilityTierBeenSet: () => true,
        getDataSyncLevel: () => DataSyncLevel.Full,
        getSyncConsentRecord: () => ({
          tier: SyncObservabilityTier.Full,
          organizationId: identity.organizationId,
          bound: true,
        }),
      },
      sessionSyncIdentity: {
        computeTargetId: () => computeTargetId,
        // The registered id above is the only one this run ever answers.
        lastLiveTargetRefusal: () => null,
        isHttpReady: () => true,
      },
      syncEgressGate: {
        sessionMetadataAllowed: () => true,
      },
      rendererGates: {
        // Resolves immediately, which is the harness running WITHOUT the
        // renderer rather than the harness defeating a gate: `src/main/sync`
        // invariant 9 is that no lane's delivery may be gated on renderer or
        // window state, so a lane that needed this to block would already be
        // in violation. The cost is stated rather than implied — this lane
        // exercises no PACING, so it cannot show that the production slot
        // yields to the renderer as intended.
        waitForRendererBackgroundSlot: () => Promise.resolve(),
      },
      appOtelRuntime: input.appOtelRuntime,
      getApiKey: () => bearer,
      getServerCapabilities: () => input.serverCapabilities,
      getTranscriptComputeTargetId: () => computeTargetId,
      // ISS-12097: `rehearsal-build-store.ts` runs the import and its backfills
      // to completion and closes the store before this opens it, so no
      // initial projection is pending; `false` would hold the session and
      // invocation lanes forever.
      getDashboardRuntime: () => ({
        syncSource: db.syncSource,
        isInitialSessionProjectionReady: () => true,
        // This runner owns no collectors, so it never claims an empty store.
        getIngestProgress: () => ({
          complete: false,
          preparing: false,
          quarantinedCount: 0,
        }),
      }),
      getTranscriptSync: () => null,
      // tsx resolves a Worker entry as the `.js` the source names, which does
      // not exist before a build, so the worker preparer cannot start under
      // this runner. The in-process preparer is the same code path the service
      // itself falls back to; the worker hop is covered by the node suite and
      // deliberately NOT claimed by this lane.
      preparePayloads: inProcessAgentSessionPayloadPreparer,
      // The all-lanes remainder, teed off the production burn-down sampler so
      // every lane's `sourceKey` is derived in exactly one place.
      onSyncBurndownSample: (snapshot) => {
        burndown.snapshot = snapshot;
      },
    })
  );
}

export type HarnessDrainResult = {
  sessionLaneDrained: boolean;
  laneRemainders: LiveSyncLaneRemainder[];
};

/**
 * Tick the session, component and invocation-parts lanes until each reaches
 * its own `drained` verdict or `deadline` passes. `onTick` sees every tick, so
 * a caller can keep the last progress it reported. The lanes may come from any
 * composition whose burn-down samples land in `burndown`.
 */
export async function drainHarnessSyncLanes(input: {
  lanes: DesktopSyncLanes;
  burndown: HarnessBurndownSlot;
  deadline: number;
  onTick?: (lanes: DesktopSyncLanes) => void;
}): Promise<HarnessDrainResult> {
  const { lanes, burndown } = input;
  let sessionLaneDrained = false;
  let laneRemainders: LiveSyncLaneRemainder[] = [];
  while (Date.now() < input.deadline) {
    lanes.agentSessionSync.refresh();
    await lanes.agentSessionSync.whenSessionSyncSettled();
    await lanes.agentSessionSync.whenComponentSyncSettled();
    await lanes.agentComponentInvocationSync.syncOnce();
    input.onTick?.(lanes);

    const progress = lanes.agentSessionSync.getSyncProgress();
    // The session lane's own queues gate the (much heavier) all-lanes read:
    // `caughtUp` is a PER-LANE signal and is documented as never a whole-app
    // completeness claim, so it is a cheap in-memory "is it worth asking?"
    // and never the answer. The answer is the burn-down sample below, which
    // holds the invocation-parts and component-inventory queues to their own
    // `drained` verdict — without it this loop stops both lanes the moment the
    // session lane settles, with parts still owed and nothing saying so.
    if (
      progress.caughtUp &&
      progress.pendingBackfillSessions === 0 &&
      progress.pendingIncrementalSessions === 0
    ) {
      sessionLaneDrained = true;
      laneRemainders = await sampleHarnessLaneRemainders(
        lanes.syncBurndownReporter,
        burndown
      );
      if (allHarnessLanesDrained(laneRemainders)) {
        return { sessionLaneDrained, laneRemainders };
      }
    }
    await sleep(DRAIN_POLL_INTERVAL_MS);
  }
  // One last sample so the report can NAME the lane that still owes work
  // rather than reporting only that the budget expired. Best-effort: a
  // sample that cannot complete leaves the remainders empty, which the
  // verdict reports as unmeasured rather than as drained.
  laneRemainders = await sampleHarnessLaneRemainders(
    lanes.syncBurndownReporter,
    burndown
  );
  return { sessionLaneDrained, laneRemainders };
}

/**
 * Take ONE fresh burn-down sample and fold the lanes this harness drives.
 *
 * The snapshot slot is cleared first because `sampleOnce` deliberately swallows
 * a failed store read — a diagnostic must never disturb a lane — so a stale
 * all-zero snapshot from an earlier tick would otherwise be read as this tick's
 * evidence and green the run on a measurement that did not happen.
 */
async function sampleHarnessLaneRemainders(
  reporter: SyncBurndownReporter,
  slot: HarnessBurndownSlot
): Promise<LiveSyncLaneRemainder[]> {
  slot.snapshot = null;
  await reporter.sampleOnce();
  return harnessLaneRemainders(slot.snapshot);
}

/**
 * The fold over one burn-down sample. A parameter rather than an inline read of
 * the slot: `sampleOnce` fills the slot through `onSyncBurndownSample`, which
 * tsc cannot see, so it keeps the `slot.snapshot = null` narrowing across the
 * `await` and types the inline read as `never`.
 */
function harnessLaneRemainders(
  snapshot: SyncBurndownSnapshot | null
): LiveSyncLaneRemainder[] {
  return (snapshot?.lanes ?? [])
    .filter((lane) => HARNESS_DRIVES_LANE[lane.lane])
    .map((lane) => ({
      lane: lane.lane,
      state: lane.state,
      itemsRemaining: lane.itemsRemaining,
    }));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
