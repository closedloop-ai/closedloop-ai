import { readFile, writeFile } from "node:fs/promises";
import { z } from "zod";
import { NO_AGENT_SESSION_SYNC_CAPABILITIES } from "../src/main/agent-sync/agent-session-sync-capabilities.js";
import type { DesktopSyncLanes } from "../src/main/agent-sync/desktop-sync-lane-composition.js";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import { inertDesktopOtelRuntime } from "../test/inert-desktop-otel-runtime.js";
import {
  composeHarnessDesktopLanes,
  drainHarnessSyncLanes,
  type HarnessBurndownSlot,
  readStoreOwnerIdentity,
} from "./live-sync-desktop-lanes.js";
import {
  collectLiveSyncViolations,
  type LiveSyncCounts,
  type LiveSyncHarnessReport,
  type LiveSyncLaneRemainder,
  type LiveSyncObservations,
  observeGatewayLog,
  tallySyncBatch,
} from "./live-sync-harness-report.js";
import { openRehearsalDb } from "./rehearsal-build-store.js";

const DEFAULT_BUDGET_MS = 15 * 60 * 1000;

const HARNESS_MACHINE_NAME = "live-sync-harness";

const MIN_BUDGET_MS = 1000;
const MAX_BUDGET_MS = 40 * 60 * 1000;

function readFlag(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is required; see this script's header.`);
  }
  return value;
}

function resolveBudgetMs(raw: string | undefined): number {
  if (raw === undefined) {
    return DEFAULT_BUDGET_MS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    console.warn(
      `[live-sync-harness] ignoring unusable --budget-ms ${JSON.stringify(raw)}; using ${DEFAULT_BUDGET_MS}ms.`
    );
    return DEFAULT_BUDGET_MS;
  }
  return Math.min(Math.max(parsed, MIN_BUDGET_MS), MAX_BUDGET_MS);
}

async function readCorpusCounts(
  db: Awaited<ReturnType<typeof openRehearsalDb>>
): Promise<LiveSyncCounts> {
  const sessions = await db.sessions.count();

  const rows = await db.prisma.read((reader) =>
    reader.$queryRawUnsafe<{ cnt: number | bigint }[]>(
      "SELECT COUNT(*) AS cnt FROM token_events"
    )
  );
  return { sessions, events: Number(rows[0]?.cnt ?? 0) };
}

const cloudCountsSchema = z.object({
  sessions: z.number().int().nonnegative(),
  events: z.number().int().nonnegative(),
});

const drainReportSchema = z
  .object({
    sessionLaneDrained: z.boolean(),
    durationMs: z.number(),
    budgetMs: z.number(),
    sessionsDelivered: z.number(),
    lanes: z.array(
      z.object({
        lane: z.string(),
        accepted: z.number(),
        rejected: z.number(),
        deferred: z.number(),
        deadLettered: z.number(),
        reasons: z.array(z.string()),
      })
    ),
    deadLetters: z.object({
      sessions: z.number(),
      components: z.number(),
      invocationParts: z.number(),
    }),
    syncFailures: z.array(z.string()),
    rejectedDetails: z.array(z.string()),

    laneRemainders: z.array(
      z.object({
        lane: z.string(),
        state: z.string(),
        itemsRemaining: z.number().nullable(),
      })
    ),
    corpus: cloudCountsSchema,
  })
  .passthrough();

async function readCloudCounts(file?: string): Promise<LiveSyncCounts | null> {
  if (!file) {
    return null;
  }
  try {
    const parsed = cloudCountsSchema.safeParse(
      JSON.parse(await readFile(file, "utf8"))
    );
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const registeredTargetSchema = z.object({
  success: z.literal(true),
  data: z.object({ id: z.uuid() }),
});

async function registerComputeTarget(
  apiOrigin: string,
  apiKey: string
): Promise<string> {
  const response = await fetch(`${apiOrigin}/compute-targets/register`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      machineName: HARNESS_MACHINE_NAME,
      platform: process.platform,
      supportedOperations: [],
    }),
  });
  const body: unknown = await response.json().catch(() => null);
  const parsed = registeredTargetSchema.safeParse(body);
  if (!parsed.success) {
    throw new Error(
      `POST /compute-targets/register answered ${response.status} with a body the harness could not read, ` +
        "so the sync lanes have no owned compute target to send under: " +
        JSON.stringify(body)
    );
  }
  return parsed.data.data.id;
}

async function runVerdictPhase(reportFile: string): Promise<void> {
  const parsed = drainReportSchema.safeParse(
    JSON.parse(await readFile(reportFile, "utf8"))
  );
  if (!parsed.success) {
    throw new Error(
      `${reportFile} is not a drain report this build can read (${parsed.error.issues[0]?.message ?? "unknown"}). The drain phase must run, and finish, before the verdict.`
    );
  }
  const report: LiveSyncHarnessReport = {
    ...(parsed.data as LiveSyncHarnessReport),
    cloud: await readCloudCounts(readFlag("cloud-counts")),
  };
  await writeFile(reportFile, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  reportVerdict(report, reportFile);
}

function reportVerdict(
  report: LiveSyncHarnessReport,
  reportFile: string
): void {
  const violations = collectLiveSyncViolations(report);
  if (violations.length === 0) {
    console.log(
      `[live-sync-harness] drained ${report.sessionsDelivered} session(s) in ${report.durationMs}ms ` +
        "with no rejected batch, dead letter or failed tick"
    );
    return;
  }
  for (const violation of violations) {
    console.error(`::error::[live-sync-harness] ${violation}`);
  }
  throw new Error(
    `${violations.length} live-sync violation(s); see ${reportFile}.`
  );
}

async function main(): Promise<void> {
  const reportFile = readFlag("report");
  if (!reportFile) {
    throw new Error(
      "usage: tsx scripts/live-sync-harness.ts --store <dir> --report <file.json> [--budget-ms <n>]\n" +
        "   or: tsx scripts/live-sync-harness.ts --verdict --report <file.json> --cloud-counts <file.json>"
    );
  }
  if (process.argv.includes("--verdict")) {
    await runVerdictPhase(reportFile);
    return;
  }
  const storeDir = readFlag("store");
  if (!storeDir) {
    throw new Error("--store <dir> is required for the drain phase.");
  }
  const budgetMs = resolveBudgetMs(readFlag("budget-ms"));
  const apiOrigin = requireEnv("CL_AUTH_API_ORIGIN");
  const apiKey = requireEnv("CLOSEDLOOP_API_KEY");
  const log = (message: string) =>
    console.log(`[live-sync-harness] ${message}`);
  log(`api=${apiOrigin} budget=${budgetMs}ms`);

  const observations: LiveSyncObservations = {
    lanes: new Map(),
    syncFailures: [],
    rejectedDetails: [],
  };
  const stopObservingLog = observeGatewayLog(gatewayLog, observations);

  const db = await openRehearsalDb(storeDir);
  const startedAt = Date.now();
  let sessionLaneDrained = false;
  let sessionsDelivered = 0;
  let deadLetters = { sessions: 0, components: 0, invocationParts: 0 };
  let corpus: LiveSyncCounts = { sessions: 0, events: 0 };
  let laneRemainders: LiveSyncLaneRemainder[] = [];
  const burndown: HarnessBurndownSlot = { snapshot: null };

  let lanes: DesktopSyncLanes | null = null;

  try {
    const identity = await readStoreOwnerIdentity(db);
    corpus = await readCorpusCounts(db);
    log(
      `store: ${corpus.sessions} session(s), ${corpus.events} token event(s), owner org ${identity.organizationId}`
    );

    const computeTargetId = await registerComputeTarget(apiOrigin, apiKey);
    log(`registered compute target ${computeTargetId}`);
    const otel = inertDesktopOtelRuntime({
      onSyncBatch: (input) => tallySyncBatch(observations, input),
    });

    lanes = composeHarnessDesktopLanes({
      db,
      identity,
      apiOrigin,
      bearer: apiKey,
      computeTargetId,

      serverCapabilities: NO_AGENT_SESSION_SYNC_CAPABILITIES,
      appOtelRuntime: otel,
      burndown,
    });

    lanes.agentSessionSync.start();
    lanes.agentComponentInvocationSync.start();

    const drained = await drainHarnessSyncLanes({
      lanes,
      burndown,
      deadline: startedAt + budgetMs,
      onTick: (ticked) => {
        const progress = ticked.agentSessionSync.getSyncProgress();
        sessionsDelivered = progress.deliveredSessions ?? sessionsDelivered;
        deadLetters = {
          sessions: progress.deadLetteredSessions,
          components: progress.deadLetteredComponents,
          // ISS-5347: the invocation lane's own counter. The two above come
          // from `sync_state.dead_lettered_ids`, which that ticket records as
          // never covering this lane — so reading only them reported a lane
          // that had abandoned rows as clean.
          invocationParts:
            ticked.agentComponentInvocationSync.deadLetteredPartCount,
        };
      },
    });
    sessionLaneDrained = drained.sessionLaneDrained;
    laneRemainders = drained.laneRemainders;
  } finally {
    lanes?.agentSessionSync.stop();
    lanes?.agentComponentInvocationSync.stop();
    await db.close().catch(() => undefined);
    stopObservingLog();
  }

  const report: LiveSyncHarnessReport = {
    sessionLaneDrained,
    durationMs: Date.now() - startedAt,
    budgetMs,
    sessionsDelivered,
    lanes: [...observations.lanes.values()],
    deadLetters,
    syncFailures: observations.syncFailures,
    rejectedDetails: observations.rejectedDetails,
    laneRemainders,
    corpus,

    cloud: null,
  };
  await writeFile(reportFile, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  log(
    `drain finished: sessionLaneDrained=${report.sessionLaneDrained} ` +
      `delivered=${report.sessionsDelivered} in ${report.durationMs}ms; ` +
      `report written to ${reportFile}`
  );
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
