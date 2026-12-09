/**
 * ISS-13459: the golden corpus, imported once, is synced by Desktop's lane
 * composition (`live-sync-harness.ts`'s) and by the headless daemon's
 * (`composeDaemonLanes`, under a real `DaemonSessionRuntime`, registrar and
 * settings store), each from its own copy of the store and against the same stub
 * cloud. Every session, component-inventory and invocation-parts payload the two
 * send is diffed, and any difference fails.
 *
 * Both copies open through `openRehearsalDb`, so the store's clock, retention
 * window and billing detector are the corpus's, not this machine's: what varies
 * between the two runs is the lane composition and nothing else.
 */
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  diffParityPayloads,
  PARITY_LANES,
  type ParityLane,
  type ParityRequest,
} from "../scripts/daemon-desktop-parity.js";
import {
  composeHarnessDesktopLanes,
  drainHarnessSyncLanes,
  type HarnessBurndownSlot,
  type HarnessDrainResult,
  readStoreOwnerIdentity,
  type StoreOwnerIdentity,
} from "../scripts/live-sync-desktop-lanes.js";
import { allHarnessLanesDrained } from "../scripts/live-sync-harness-report.js";
import {
  assertBackfillsClean,
  claimRehearsalOwnerIdentity,
  openRehearsalDb,
  REHEARSAL_STORE_FILE,
  runBootImport,
  runRehearsalBackfills,
  stageCorpusIntoTemp,
} from "../scripts/rehearsal-build-store.js";
import { openDaemonAuthContext } from "../src/daemon/daemon-auth-context.js";
import {
  composeDaemonLanes,
  createDaemonCloudIdentity,
} from "../src/daemon/daemon-cloud.js";
import { DaemonSessionRuntime } from "../src/daemon/daemon-session-runtime.js";
import { DAEMON_STORE_KEY_ITEM } from "../src/daemon/keychain/keychain-backend.js";
import { KeychainSafeStorage } from "../src/daemon/keychain/keychain-safe-storage.js";
import { inProcessAgentSessionPayloadPreparer } from "../src/main/agent-sync/agent-session-payload-preparation.js";
import { capabilitiesFromRegistration } from "../src/main/agent-sync/agent-session-sync-capabilities.js";
import type { AgentCaptureCore } from "../src/main/dashboard/agent-capture-core.js";
import type { SqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { memoryKeychain } from "./helpers/daemon-auth-harness.js";
import {
  ALL_SERVER_CAPABILITIES,
  CLOUD_PATHS,
  type StubAccount,
  type StubCloud,
  startStubCloud,
} from "./helpers/daemon-cloud-stub.js";
import { forkSourceWorker } from "./helpers/node-utility-process-test-fork.js";
import { inertDesktopOtelRuntime } from "./inert-desktop-otel-runtime.js";

/**
 * Sized against run-node-tests' 900s cap (`DEFAULT_RUNNER_TIMEOUT_MS`), which
 * kills the whole run unnamed: the import, both drains and the case's slack
 * total 390s, against a suite that takes 40-80s.
 */
const IMPORT_TIMEOUT_MS = 3 * 60_000;
/** Per side; a drain that runs out reds the case with the lane still owing. */
const DRAIN_BUDGET_MS = 75_000;
/** Both drains, plus the slack that lets a spent drain red the case first. */
const PARITY_TIMEOUT_MS = 2 * DRAIN_BUDGET_MS + 60_000;
const REFRESH_TOKEN_LIFETIME_MS = 86_400_000;

const LANE_ROUTE: Record<ParityLane, string> = {
  sessions: CLOUD_PATHS.sessions,
  components: CLOUD_PATHS.components,
  invocationParts: CLOUD_PATHS.invocations,
};

const ROOT = mkdtempSync(path.join(tmpdir(), "cl-parity-"));
let cloud: StubCloud;
let owner: StoreOwnerIdentity;
let account: StubAccount;

beforeAll(async () => {
  const storeDir = path.join(ROOT, "store");
  await buildGoldenStore(storeDir);
  const db = await openRehearsalDb(storeDir);
  try {
    owner = await readStoreOwnerIdentity(db);
  } finally {
    await db.close();
  }
  account = { refreshToken: "parity-refresh", ...owner };
  cloud = await startStubCloud([account]);
  for (const side of ["desktop", "daemon"]) {
    mkdirSync(path.join(ROOT, side), { recursive: true });
    copyFileSync(
      path.join(storeDir, REHEARSAL_STORE_FILE),
      path.join(ROOT, side, REHEARSAL_STORE_FILE)
    );
  }
}, IMPORT_TIMEOUT_MS);

afterAll(async () => {
  await cloud?.stop();
  rmSync(ROOT, { recursive: true, force: true });
});

describe("daemon sync parity with Desktop (ISS-13459)", () => {
  test(
    "the daemon sends the cloud what Desktop sends for the golden corpus",
    async () => {
      const desktop = await recordRun(runDesktop);
      const daemon = await recordRun(runDaemon);

      for (const side of [desktop, daemon]) {
        expect(side.drain.sessionLaneDrained).toBe(true);
        expect(allHarnessLanesDrained(side.drain.laneRemainders)).toBe(true);
      }
      // A run that sent nothing would diff clean against another that did too.
      for (const lane of PARITY_LANES) {
        expect(desktop.requests[lane].length, lane).toBeGreaterThan(0);
      }
      expect(diffParityPayloads(desktop.requests, daemon.requests)).toEqual([]);
    },
    PARITY_TIMEOUT_MS
  );
});

type SideRun = {
  drain: HarnessDrainResult;
  requests: Record<ParityLane, ParityRequest[]>;
};

async function recordRun(
  run: () => Promise<HarnessDrainResult>
): Promise<SideRun> {
  const began = cloud.requests.length;
  const drain = await run();
  const sent = cloud.requests.slice(began);
  const onRoute = (lane: ParityLane) =>
    sent.filter((request) => request.path === LANE_ROUTE[lane]);
  return {
    drain,
    requests: {
      sessions: onRoute("sessions"),
      components: onRoute("components"),
      invocationParts: onRoute("invocationParts"),
    },
  };
}

/** What `rehearsal-build-store.ts`'s own `main()` builds, minus its manifest. */
async function buildGoldenStore(storeDir: string): Promise<void> {
  const stagingDir = stageCorpusIntoTemp();
  const db = await openRehearsalDb(storeDir);
  try {
    await runBootImport(db, stagingDir, () => undefined);
    assertBackfillsClean(
      await runRehearsalBackfills(db, stagingDir, () => undefined)
    );
    await db.whenBootMaintenanceSettled();
    await claimRehearsalOwnerIdentity(db);
  } finally {
    await db.close();
    rmSync(stagingDir, { recursive: true, force: true });
  }
}

async function runDesktop(): Promise<HarnessDrainResult> {
  const db = await openRehearsalDb(path.join(ROOT, "desktop"));
  const burndown: HarnessBurndownSlot = { snapshot: null };
  const lanes = composeHarnessDesktopLanes({
    db,
    identity: owner,
    apiOrigin: cloud.origin,
    bearer: cloud.accessTokenFor(account),
    computeTargetId: cloud.targetIdFor(account),
    // What Desktop's registrar records from the stub's registration, so both
    // sides send under the capabilities the daemon negotiates for itself.
    serverCapabilities: capabilitiesFromRegistration(ALL_SERVER_CAPABILITIES),
    appOtelRuntime: inertDesktopOtelRuntime(),
    burndown,
  });
  try {
    lanes.agentSessionSync.start();
    lanes.agentComponentInvocationSync.start();
    return await drainHarnessSyncLanes({
      lanes,
      burndown,
      deadline: Date.now() + DRAIN_BUDGET_MS,
    });
  } finally {
    lanes.agentSessionSync.stop();
    lanes.agentComponentInvocationSync.stop();
    await db.close();
  }
}

/**
 * The daemon root's own sign-in, registration and consent path, from what
 * `closedloop login` leaves on disk, with the capture core's slot filled by the
 * rehearsal store.
 */
async function runDaemon(): Promise<HarnessDrainResult> {
  const dataDir = path.join(ROOT, "daemon");
  const safeStorage = new KeychainSafeStorage(
    memoryKeychain(),
    DAEMON_STORE_KEY_ITEM
  );
  const auth = openDaemonAuthContext({ dataDir, safeStorage });
  const settings = auth.stores.settingsStore;
  settings.setApiOrigin(cloud.origin);
  auth.sessionStore.setSession({
    refreshToken: account.refreshToken,
    refreshTokenExpiresAt: new Date(
      Date.now() + REFRESH_TOKEN_LIFETIME_MS
    ).toISOString(),
    userId: account.userId,
    organizationId: account.organizationId,
    gatewayId: auth.identity.resolveDeviceDescriptor().gatewayId,
  });
  const session = new DaemonSessionRuntime({
    dataDir,
    sessionStore: auth.sessionStore,
    safeStorage,
    popSigner: auth.identity.popSigner,
    resolveGatewayId: () => auth.identity.getGatewayId(),
    resolveApiOrigin: auth.resolveApiOrigin,
  });
  const cloudIdentity = createDaemonCloudIdentity({
    session,
    settings,
    getGatewayId: () => auth.identity.getGatewayId(),
  });
  const db = await openRehearsalDb(dataDir);
  const burndown: HarnessBurndownSlot = { snapshot: null };
  const daemonLanes = composeDaemonLanes({
    dataDir,
    session,
    settings,
    cloud: cloudIdentity,
    appOtelRuntime: inertDesktopOtelRuntime(),
    getCaptureCore: () => rehearsalCaptureCore(db),
    isShuttingDown: () => false,
    onLevelRecorded: () => undefined,
    forkWorker: (modulePath, args, options) =>
      forkSourceWorker(modulePath, args, options),
    preparePayloads: inProcessAgentSessionPayloadPreparer,
    onSyncBurndownSample: (snapshot) => {
      burndown.snapshot = snapshot;
    },
  });
  try {
    await session.restore();
    cloudIdentity.registrar.restart();
    await cloudIdentity.registrar.settled();
    daemonLanes.applyConsent(DataSyncLevel.Full);
    daemonLanes.start();
    return await drainHarnessSyncLanes({
      lanes: daemonLanes.lanes,
      burndown,
      deadline: Date.now() + DRAIN_BUDGET_MS,
    });
  } finally {
    daemonLanes.stop();
    cloudIdentity.registrar.stop();
    session.stop();
    await db.close();
  }
}

/**
 * The two members of the capture core the sync lanes read. The real core opens
 * the store on this machine's clock and 90-day retention window, which purges
 * most of the corpus before either side could sync it.
 */
function rehearsalCaptureCore(db: SqliteAgentDatabase): AgentCaptureCore {
  const port: Pick<
    AgentCaptureCore,
    "syncSource" | "isInitialSessionProjectionReady"
  > = {
    syncSource: db.syncSource,
    isInitialSessionProjectionReady: () => true,
  };
  return port as AgentCaptureCore;
}
