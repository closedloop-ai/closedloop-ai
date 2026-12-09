import fs from "node:fs";
import path from "node:path";
import { discardPartialLaunch } from "../e2e/helpers/desktop-app";
import { type MockCloudServer, readBackFromCloud } from "./mock-cloud-server";
import {
  establishSoakPageReadPopulation,
  findDbHostPids,
  isAppAlive,
  launchSoakApp,
  probePageRead,
  seedProfile,
  waitForAuthenticated,
  waitForHello,
} from "./soak-app";
import type { ReadBackResponse } from "./soak-cloud-content";
import { buildCycleRecord } from "./soak-cycle-record";
import {
  baselineOutboxIds,
  localSessionIds,
  outboxDepths,
  sessionIdsWithEvents,
} from "./soak-db";
import { newPageReadStats } from "./soak-page-read";
import { loadAvg1, loadGate, log, sleep } from "./soak-support";
import type {
  AuthBlobs,
  CycleContext,
  CycleRecord,
  CycleState,
  CycleWorkspace,
  LaunchedSoakApp,
  Mode,
  OutboxDepths,
  SoakOptions,
} from "./soak-types";

const OUTBOX_POLL_MS = 5000;
const DB_HOST_RECOVERY_DEADLINE_MS = 60_000;
const DB_HOST_RECOVERY_POLL_MS = 2000;
const APPKILL_RELAUNCH_SETTLE_MS = 3000;
const FINAL_ACK_SETTLE_MS = 2000;
const APP_CLOSE_GRACE_MS = 1000;
const DRAIN_PROGRESS_LOG_MS = 60_000;

export async function runCycle(
  cycleIndex: number,
  options: SoakOptions,
  mock: MockCloudServer,
  auth: AuthBlobs,
  homes: Record<string, string>,
  phases: CyclePhases = REAL_CYCLE_PHASES
): Promise<CycleRecord> {
  const loadAvgStart = await phases.loadGate(options.loadGateMax);
  const startedAt = new Date().toISOString();
  const startMs = Date.now();
  const workspace = await phases.prepareWorkspace(
    cycleIndex,
    options,
    mock,
    auth
  );
  log(
    `cycle ${cycleIndex} (${options.mode}): baseline outbox=${workspace.startDepths.pending} invocation=${workspace.startDepths.invocationPending} load=${loadAvgStart.toFixed(1)}`
  );

  const context: CycleContext = {
    cycleIndex,
    options,
    mock,
    homes,
    workspace,
    startMs,
  };
  let launched: LaunchedSoakApp;
  try {
    launched = await phases.launch(workspace, mock, homes);
  } catch (failure) {
    await discardPartialLaunch(async () => {
      try {
        preserveCycleArtifacts(context);
      } finally {
        await fs.promises.rm(workspace.userDataDir, {
          recursive: true,
          force: true,
        });
      }
    });
    throw failure;
  }
  const state = newCycleState(launched, workspace.startDepths.pending);

  await phases.drain(context, state);

  await phases.settle(FINAL_ACK_SETTLE_MS);
  const endDepths = await phases.readFinalDepths(workspace.dbPath, state.notes);
  const readBack = await quiesceThenReadBack(
    () => phases.shutdown(state.launched),
    () => phases.readBack(mock, state.notes)
  );

  const record = buildCycleRecord(context, state, {
    startedAt,
    loadAvgStart,
    endDepths,
    readBack,
  });
  preserveCycleArtifacts(context);
  fs.rmSync(workspace.userDataDir, { recursive: true, force: true });
  return record;
}

export async function quiesceThenReadBack<T>(
  quiesce: () => Promise<void>,
  readBack: () => Promise<T>
): Promise<T> {
  await quiesce();
  return await readBack();
}

async function prepareCycleWorkspace(
  cycleIndex: number,
  options: SoakOptions,
  mock: MockCloudServer,
  auth: AuthBlobs
): Promise<CycleWorkspace> {
  const userDataDir = path.join(options.workRoot, `cycle-${cycleIndex}`);
  fs.rmSync(userDataDir, { recursive: true, force: true });
  mock.resetStats();
  seedProfile(userDataDir, options.snapshot, mock, auth);
  const dbPath = path.join(userDataDir, "agent-dashboard.sqlite");
  const artifactsDir = path.join(options.workRoot, "artifacts");
  fs.mkdirSync(artifactsDir, { recursive: true });
  const stdioLogPath = path.join(
    artifactsDir,
    `cycle-${cycleIndex}-${options.mode}-stdio.log`
  );
  fs.rmSync(stdioLogPath, { force: true });
  const baseline = await baselineOutboxIds(dbPath);
  const localIds = await localSessionIds(dbPath);
  const withEvents = await sessionIdsWithEvents(dbPath);
  const startDepths = await outboxDepths(dbPath);
  return {
    userDataDir,
    dbPath,
    artifactsDir,
    stdioLogPath,
    baseline,
    localSessionIds: localIds,
    localSessionsWithEvents: withEvents,
    startDepths,
  };
}

function newCycleState(
  launched: LaunchedSoakApp,
  startDepth: number
): CycleState {
  return {
    launched,
    oomHitSets: [launched.oomHits],
    pageReads: newPageReadStats(),
    monotonicViolations: [],
    notes: [],
    failReasons: [],
    dbHostKills: 0,
    dbHostRecovered: null,
    appKills: 0,
    appRelaunched: null,
    unexpectedAppExit: false,
    drainCompleted: false,
    lastDepth: startDepth,
  };
}

async function runDrainPhase(
  context: CycleContext,
  state: CycleState
): Promise<void> {
  try {
    await waitForAuthenticated(state.launched.page);
    await waitForHello(context.mock);
    state.notes.push("auth+hello ok");
    const expectedTotal = await establishSoakPageReadPopulation(
      state.launched.page,
      state.pageReads
    );
    if (expectedTotal === null) {
      state.failReasons.push("page_read_population_not_established");
    } else {
      state.notes.push(`page-read population established at ${expectedTotal}`);
    }
    await pollDrainToCompletion(context, state);
  } catch (error) {
    state.failReasons.push(`harness_error: ${String(error).slice(0, 300)}`);
    state.notes.push(
      `harness_error stack: ${(error instanceof Error ? (error.stack ?? error.message) : String(error)).slice(0, 1200)}`
    );
  }
}

async function pollDrainToCompletion(
  context: CycleContext,
  state: CycleState
): Promise<void> {
  const { options, workspace, startMs } = context;
  const injectAtDepth = planInjectionDepth(
    options.mode,
    workspace.startDepths.pending
  );
  let injected = false;
  const budgetDeadline = startMs + options.drainBudgetMs;
  let lastProgressLogMs = Date.now();

  for (;;) {
    await sleep(OUTBOX_POLL_MS);
    if (Date.now() - lastProgressLogMs >= DRAIN_PROGRESS_LOG_MS) {
      lastProgressLogMs = Date.now();
      logDrainProgress(context, state);
    }

    const depths = await readDepthsOrNote(workspace.dbPath, state.notes);
    if (!depths) {
      if (Date.now() > budgetDeadline) {
        state.failReasons.push("drain_budget_exceeded");
        break;
      }
      continue;
    }

    const alive = await sampleDrainState(context, state, depths);
    if (!alive) {
      break;
    }

    if (!injected && injectAtDepth >= 0 && depths.pending <= injectAtDepth) {
      injected = true;
      await injectCrash(context, state, depths.pending);
    }

    if (depths.pending === 0) {
      state.drainCompleted = true;
      break;
    }
    if (Date.now() > budgetDeadline) {
      state.failReasons.push("drain_budget_exceeded");
      break;
    }
  }
}

function planInjectionDepth(mode: Mode, startDepth: number): number {
  if (mode === "clean") {
    return -1;
  }
  return Math.floor(startDepth * (0.25 + Math.random() * 0.5));
}

export async function sampleDrainState(
  context: CycleContext,
  state: CycleState,
  depths: OutboxDepths
): Promise<boolean> {
  if (!isAppAlive(state.launched)) {
    state.unexpectedAppExit = true;
    state.failReasons.push("app_exited_unexpectedly");
    return false;
  }
  if (depths.pending > state.lastDepth) {
    state.monotonicViolations.push({
      atMs: Date.now() - context.startMs,
      from: state.lastDepth,
      to: depths.pending,
    });
  }
  state.lastDepth = depths.pending;

  await probePageRead(state.launched.page, state.pageReads);
  return true;
}

function logDrainProgress(context: CycleContext, state: CycleState): void {
  const stats = context.mock.stats();
  log(
    `cycle ${context.cycleIndex}: depth=${state.lastDepth} synced=${stats.syncedSessionIds.length} raw=${stats.rawSessionReceives} reads(ok=${state.pageReads.ok} err=${state.pageReads.errors} to=${state.pageReads.timeouts}) load=${loadAvg1().toFixed(1)}`
  );
}

async function readDepthsOrNote(
  dbPath: string,
  notes: string[]
): Promise<OutboxDepths | null> {
  try {
    return await outboxDepths(dbPath);
  } catch (error) {
    notes.push(`outbox poll failed: ${String(error).slice(0, 200)}`);
    return null;
  }
}

async function injectCrash(
  context: CycleContext,
  state: CycleState,
  depthAtInjection: number
): Promise<void> {
  if (context.options.mode === "dbkill") {
    await injectDbHostKill(context, state, depthAtInjection);
    return;
  }
  if (context.options.mode === "appkill") {
    await injectAppKill(context, state, depthAtInjection);
  }
}

async function injectDbHostKill(
  context: CycleContext,
  state: CycleState,
  depthAtInjection: number
): Promise<void> {
  const appPid = state.launched.child.pid;
  const pids = findDbHostPids(context.workspace.userDataDir, appPid);
  if (pids.length === 0) {
    state.notes.push("dbkill: no db-host pid found at injection point");
    state.failReasons.push("dbkill_target_not_found");
    return;
  }
  for (const pid of pids) {
    process.kill(pid, "SIGKILL");
  }
  state.dbHostKills += pids.length;
  log(
    `cycle ${context.cycleIndex}: SIGKILLed db-host pid(s) ${pids.join(",")} at depth ${depthAtInjection}`
  );
  state.dbHostRecovered = false;
  state.dbHostRecovered = await waitForDbHostRestart(
    context.workspace.userDataDir,
    appPid,
    pids
  );
  if (!state.dbHostRecovered) {
    state.failReasons.push("db_host_not_restarted_within_60s");
  }
}

async function waitForDbHostRestart(
  userDataDir: string,
  appPid: number | undefined,
  killedPids: number[]
): Promise<boolean> {
  const recoveryDeadline = Date.now() + DB_HOST_RECOVERY_DEADLINE_MS;
  while (Date.now() < recoveryDeadline) {
    await sleep(DB_HOST_RECOVERY_POLL_MS);
    const fresh = findDbHostPids(userDataDir, appPid).filter(
      (pid) => !killedPids.includes(pid)
    );
    if (fresh.length > 0) {
      return true;
    }
  }
  return false;
}

async function injectAppKill(
  context: CycleContext,
  state: CycleState,
  depthAtInjection: number
): Promise<void> {
  const pid = state.launched.child.pid;
  log(
    `cycle ${context.cycleIndex}: SIGKILLing whole app pid ${pid} at depth ${depthAtInjection}`
  );
  if (pid) {
    process.kill(pid, "SIGKILL");
  }
  state.appKills += 1;
  await sleep(APPKILL_RELAUNCH_SETTLE_MS);
  state.appRelaunched = false;
  state.launched = await launchSoakApp(
    context.workspace.userDataDir,
    context.mock,
    context.homes,
    context.workspace.stdioLogPath
  );
  state.oomHitSets.push(state.launched.oomHits);
  await waitForAuthenticated(state.launched.page);
  state.appRelaunched = true;
  state.notes.push("app relaunched after SIGKILL");
}

async function readFinalDepths(
  dbPath: string,
  notes: string[]
): Promise<OutboxDepths> {
  try {
    return await outboxDepths(dbPath);
  } catch (error) {
    notes.push(`final outbox read failed: ${String(error).slice(0, 200)}`);
    return { pending: -1, deadLettered: -1, invocationPending: -1 };
  }
}

async function shutdownSoakApp(launched: LaunchedSoakApp): Promise<void> {
  try {
    const child = launched.child;
    await launched.app.close().catch(() => undefined);
    await sleep(APP_CLOSE_GRACE_MS);
    if (child.exitCode === null && child.pid) {
      process.kill(child.pid, "SIGKILL");
    }
  } catch {}
}

function preserveCycleArtifacts(context: CycleContext): void {
  const { workspace, cycleIndex, options } = context;
  const mainLog = path.join(workspace.userDataDir, "logs", "main.log");
  if (fs.existsSync(mainLog)) {
    fs.copyFileSync(
      mainLog,
      path.join(
        workspace.artifactsDir,
        `cycle-${cycleIndex}-${options.mode}-main.log`
      )
    );
  }
}

export type CyclePhases = {
  loadGate: (maxLoad: number) => Promise<number>;
  prepareWorkspace: (
    cycleIndex: number,
    options: SoakOptions,
    mock: MockCloudServer,
    auth: AuthBlobs
  ) => Promise<CycleWorkspace>;
  launch: (
    workspace: CycleWorkspace,
    mock: MockCloudServer,
    homes: Record<string, string>
  ) => Promise<LaunchedSoakApp>;
  drain: (context: CycleContext, state: CycleState) => Promise<void>;
  settle: (ms: number) => Promise<void>;
  readFinalDepths: (dbPath: string, notes: string[]) => Promise<OutboxDepths>;
  shutdown: (launched: LaunchedSoakApp) => Promise<void>;
  readBack: (
    mock: MockCloudServer,
    notes: string[]
  ) => Promise<ReadBackResponse | null>;
};

export const REAL_CYCLE_PHASES: CyclePhases = {
  loadGate,
  prepareWorkspace: prepareCycleWorkspace,
  launch: (workspace, mock, homes) =>
    launchSoakApp(workspace.userDataDir, mock, homes, workspace.stdioLogPath),
  drain: runDrainPhase,
  settle: sleep,
  readFinalDepths,
  shutdown: shutdownSoakApp,
  readBack: readBackFromCloud,
};
