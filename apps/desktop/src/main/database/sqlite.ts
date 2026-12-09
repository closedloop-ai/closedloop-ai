import { mkdir } from "node:fs/promises";
import path from "node:path";
import { captureRepoIdentity as captureRepoIdentityFn } from "../enrichment/repo-identity.js";
import type { ClaudeCodeOtelSideTableSignal } from "../otel/claude-code-otel-signal-contract.js";
import {
  isTokenUsageOtelSignal,
  persistClaudeCodeOtelSignals,
} from "../otel/claude-code-persistence.js";
import { createClaudeCodeSignalDropRecorder } from "../otel/claude-code-signal-drop.js";
import { parseCodexOtelBatch } from "../otel/codex-otel-contract.js";
import { persistCodexOtelBatch } from "../otel/codex-otel-writer.js";
import {
  reportMigrationStep,
  reportStorePerfSample,
} from "../telemetry/store-perf-telemetry.js";
import { recomputeAnalyticsRollupsFor } from "./analytics-recompute.js";
import { startBootMaintenance } from "./boot-maintenance.js";
import { createBranchCanonicalActivityReadMethods } from "./branch-activity-read.js";
import { createBranchMetricEventEvidenceMethods } from "./branch-metric-event-provenance.js";
import {
  loadCollectorIngestStores,
  saveCollectorIngestStore,
} from "./collector-ingest-store.js";
import { createSqliteDashboardQueries } from "./dashboard-queries.js";
import { safe } from "./db-helpers.js";
import { createQueryPerfRecorder } from "./db-host/db-host-query-perf.js";
import {
  type StorePerfSampler,
  startStorePerfSampler,
} from "./db-host/store-perf-sampler.js";
import { createDiagnosticsMethods } from "./diagnostics-methods.js";
import { createSqliteLifecycle } from "./live-hook.js";
import {
  BASELINE_MIGRATIONS,
  COLLAPSED_MIGRATIONS,
  LEGACY_SCHEMA_REASSERT_SEQUENCE,
} from "./migration/baseline-schema.js";
import { openMigrationDatabase } from "./migration/migration-executor.js";
import { runDesktopMigrations } from "./migration/migration-runner.js";
import { MIGRATIONS } from "./migration/migrations-manifest.js";
import { createDesktopPrisma, type DesktopPrisma } from "./prisma-client.js";
import {
  createSqliteAgentStore,
  createSqliteEventStore,
  createSqliteSessionStore,
  createSqliteTokenUsageStore,
} from "./read-stores.js";
import {
  sweepExpiredSessions,
  sweepOrphanedSessions,
} from "./session-maintenance.js";
import {
  claimUnownedSessionIdentity,
  SessionOwnerClaimSkip,
} from "./session-owner-identity.js";
import type {
  OpenSqliteAgentDatabaseOptions,
  SqliteAgentDatabase,
} from "./sqlite-contract.js";
import { createMaintenanceFacade } from "./sqlite-maintenance-facade.js";
import {
  type StaleSessionSweepSchedule,
  startStaleSessionSweepSchedule,
} from "./stale-session-sweep-schedule.js";
import {
  createSqliteSessionSyncSource,
  loadSqliteMeteredUsageRows,
} from "./sync-source.js";
import { createRowDigestProbe } from "./synced-child-row-fingerprint.js";
import { normalizeStoredTimestampFormats as normalizeStoredTimestampFormatsFn } from "./timestamp-format-maintenance.js";
import { healSessionLastActivityAtFloor } from "./token-cost-maintenance.js";
import { createTranscriptSyncStore } from "./transcript-sync-store.js";
import { createSqliteImporter } from "./write-core.js";
import { createWriteQueue, withCommittedWriteObserver } from "./write-queue.js";

export type {
  DbHostAgentDatabase,
  OpenSqliteAgentDatabaseOptions,
  SqliteAgentDatabase,
} from "./sqlite-contract.js";

export async function openSqliteAgentDatabase(
  options: OpenSqliteAgentDatabaseOptions
): Promise<SqliteAgentDatabase> {
  await mkdir(path.dirname(options.dataDir), { recursive: true });
  const { db, config: dbConfig } = await (
    options.openMigrationDatabase ?? openMigrationDatabase
  )(options.dataDir);
  const log = options.log ?? (() => {});
  try {
    await runDesktopMigrations(db, {
      migrations: MIGRATIONS,
      baselineStatements: LEGACY_SCHEMA_REASSERT_SEQUENCE,
      baselineMigrations: BASELINE_MIGRATIONS,
      collapsedMigrations: COLLAPSED_MIGRATIONS,
      log,
      onStep: options.onMigrationStep ?? reportMigrationStep,
    });
  } catch (error) {
    await db.close().catch(() => undefined);
    throw error;
  }
  const nowFn = options.now ?? (() => new Date().toISOString());
  const queue = createWriteQueue(options.onWriteTaskPhase);
  const writeSerializer = options.onCommittedWrite
    ? withCommittedWriteObserver(queue, options.onCommittedWrite)
    : queue;
  const queryPerf = createQueryPerfRecorder();
  let prisma: DesktopPrisma;
  try {
    prisma = await createDesktopPrisma(dbConfig, writeSerializer, {
      onStatementSettled: queryPerf.record,
    });
  } catch (error) {
    await db.close().catch(() => undefined);
    throw error;
  }
  const storePerfSampler: StorePerfSampler = startStorePerfSampler({
    databasePath: options.dataDir,
    recorder: queryPerf,
    emit: options.onStorePerfSample ?? reportStorePerfSample,
    ...(options.storePerfSampleIntervalMs === undefined
      ? {}
      : { intervalMs: options.storePerfSampleIntervalMs }),
    log,
  });
  options.onStorePerfSamplerStarted?.(storePerfSampler);
  const bootMaintenance = startBootMaintenance(prisma, log);
  const tokenUsage = createSqliteTokenUsageStore(prisma);
  const events = createSqliteEventStore(prisma);
  const sessions = createSqliteSessionStore(prisma);
  const signalDropRecorder = createClaudeCodeSignalDropRecorder({
    prisma,
    warn: (message) => log(message),
  });
  const agents = createSqliteAgentStore(prisma, events);
  const dashboard = createSqliteDashboardQueries(prisma, nowFn);

  const supportsRowDigest =
    options.rowDigestSupportProbe ?? createRowDigestProbe(prisma.client, log);

  const timestampHeal = await normalizeStoredTimestampFormatsFn(
    prisma,
    log,
    nowFn
  ).catch((e: unknown) => {
    log(
      `boot: timestamp-format heal failed: ${e instanceof Error ? e.message : String(e)}`
    );
    return { rewritten: 0, healedSessionIds: [] as string[] };
  });
  await recomputeAnalyticsRollupsFor(
    prisma,
    timestampHeal.healedSessionIds,
    nowFn,
    log
  ).catch((e: unknown) => {
    log(
      `boot: timestamp-format analytics recompute failed: ${e instanceof Error ? e.message : String(e)}`
    );
  });

  let sweepsBlockedByFailedHeal = false;
  let staleSessionSweep: StaleSessionSweepSchedule | null = null;
  await healSessionLastActivityAtFloor(prisma, nowFn(), log)
    .then(({ healed, failedChunks }) => {
      if (healed > 0) {
        log(`boot: floored last_activity_at on ${healed} session(s)`);
      }
      if (failedChunks > 0) {
        sweepsBlockedByFailedHeal = true;
      }
    })
    .catch((e: unknown) => {
      sweepsBlockedByFailedHeal = true;
      log(
        `boot: last-activity floor heal failed: ${e instanceof Error ? e.message : String(e)}`
      );
    });

  if (sweepsBlockedByFailedHeal) {
    log(
      "boot: skipping orphan + retention sweeps — the last-activity floor heal did not complete, and sweeping unhealed rows could stamp pre-start ended_at values or purge rows by corrupted timestamps; both retry next boot"
    );
  } else {
    await sweepOrphanedSessions(prisma, nowFn(), options.staleMinutes)
      .then(({ swept, heldBack }) => {
        if (swept > 0) {
          log(`boot: swept ${swept} orphaned session(s) to inactive/error`);
        }
        if (heldBack > 0) {
          log(
            `boot: held back ${heldBack} stale session(s) with non-canonical timestamps the format heal did not repair; they stay active`
          );
        }
      })
      .catch((e: unknown) =>
        log(
          `boot: orphaned-session sweep failed: ${e instanceof Error ? e.message : String(e)}`
        )
      );

    await sweepExpiredSessions(prisma, nowFn(), options.retentionDays)
      .then(({ purged, deferredUndelivered }) => {
        if (purged > 0) {
          log(`boot: purged ${purged} session(s) past the retention window`);
        }
        if (deferredUndelivered > 0) {
          log(
            `boot: kept ${deferredUndelivered} session(s) past the retention window that still owe the cloud a delivery (pending sync outbox row)`
          );
        }
      })
      .catch((e: unknown) =>
        log(
          `boot: retention sweep failed: ${e instanceof Error ? e.message : String(e)}`
        )
      );

    staleSessionSweep = startStaleSessionSweepSchedule({
      sweep: () => sweepOrphanedSessions(prisma, nowFn(), options.staleMinutes),
      onSwept: (sessionId) => options.emit?.(sessionId),
      log,
      intervalMs: options.staleSessionSweepIntervalMs,
    });
  }

  await claimUnownedSessionIdentity(
    prisma,
    safe(() => options.getUserIdentity?.()) ?? null
  )
    .then(({ claimed, skipped }) => {
      if (claimed > 0) {
        log(`boot: attributed ${claimed} previously unowned session(s)`);
      }
      if (skipped === SessionOwnerClaimSkip.ForeignOwnerPresent) {
        log(
          "boot: left unowned sessions unattributed — this store also holds another account's sessions, and local evidence cannot say which account the unowned ones belong to"
        );
      }
    })
    .catch((e: unknown) =>
      log(
        `boot: session owner claim failed: ${e instanceof Error ? e.message : String(e)}`
      )
    );

  const database: SqliteAgentDatabase = {
    backend: "sqlite",
    connection: null,
    prisma,
    writeQueue: queue,
    importer: createSqliteImporter(prisma, tokenUsage, {
      detectBillingMode: options.detectBillingMode,
      getUserIdentity: options.getUserIdentity,
      supportsRowDigest,
      now: nowFn,
      log,
      onPostImport: (cwd) => {
        if (!(cwd && options.resolveGitPath)) {
          return;
        }
        const gitPath = options.resolveGitPath();
        captureRepoIdentityFn(gitPath, cwd, prisma, nowFn()).catch(
          (e: unknown) =>
            log(
              `post-import repo identity capture failed: ${e instanceof Error ? e.message : String(e)}`
            )
        );
      },
      cancelInFlightWrite: (sessionId, reason) =>
        queue.cancel(sessionId, reason),
      hasUndispatchedWrite: (sessionId) =>
        queue.probeUndispatchedTask(sessionId),
    }),
    syncSource: createSqliteSessionSyncSource(prisma, log),
    transcriptSync: createTranscriptSyncStore(prisma),
    collectorIngestStores: {
      loadAll: () => loadCollectorIngestStores(prisma),
      save: (storeKey, formatVersion, payload) =>
        saveCollectorIngestStore(prisma, storeKey, formatVersion, payload),
    },
    sessions,
    agents,
    events,
    tokenUsage,
    claudeCodeOtel: {
      persistSignals: async (signals: ClaudeCodeOtelSideTableSignal[]) => {
        const admissible: ClaudeCodeOtelSideTableSignal[] = [];
        let refused = 0;
        for (const signal of signals) {
          if (isTokenUsageOtelSignal(signal)) {
            refused += 1;
            log(
              "claude-code otel signal rejected: token_usage is owned by the transcript parser and cannot be written through the OTel lane"
            );
            continue;
          }
          admissible.push(signal);
        }
        if (admissible.length === 0) {
          return { accepted: 0, rejected: refused };
        }
        const summary = await persistClaudeCodeOtelSignals(
          { prisma, events: admissible },
          {
            warn: (warning) =>
              log(
                `claude-code otel signal ${warning.index} (${warning.signalType ?? "untyped"}) rejected: ${warning.issues.join("; ")}`
              ),
            log,
          }
        );
        return {
          accepted: summary.accepted,
          rejected: summary.rejected + refused,
        };
      },
      recordSignalDrop: (input) => signalDropRecorder.record(input),
    },
    codexOtel: {
      persistBatch: async (batch: unknown) => {
        const parsedBatch = parseCodexOtelBatch(batch);
        if (
          parsedBatch.spans.length === 0 &&
          parsedBatch.tokenUsage.length === 0
        ) {
          return;
        }
        await persistCodexOtelBatch({
          prisma,
          batch: parsedBatch,
          now: nowFn(),
          getUserIdentity: options.getUserIdentity,
        });
      },
    },
    dashboard,
    getSummary: () => dashboard.getSummary(),
    run: async (sql: string, ...params: unknown[]) => {
      await prisma.write((client) => client.$executeRawUnsafe(sql, ...params));
    },
    whenBootMaintenanceSettled: async () => {
      await bootMaintenance;
    },
    claimSessionOwnerIdentity: (identity) =>
      claimUnownedSessionIdentity(prisma, identity),
    processEvent: createSqliteLifecycle(prisma, tokenUsage, {
      detectBillingMode: options.detectBillingMode,
      emit: options.emit,
      onSessionTerminal: options.onSessionTerminal,
      extractTranscript: options.extractTranscript,
      getUserIdentity: options.getUserIdentity,
      log,
      now: nowFn,
      staleMinutes: options.staleMinutes,
    }).processEvent,
    loadMeteredUsageRows: (cutoffIso: string) =>
      loadSqliteMeteredUsageRows(prisma, cutoffIso),
    ...createMaintenanceFacade({
      prisma,
      log,
      nowFn,
      detectBillingMode: options.detectBillingMode,
      getUserIdentity: options.getUserIdentity,
      supportsRowDigest,
      tokenUsage,
    }),
    ...createDiagnosticsMethods(prisma, log),
    ...createBranchCanonicalActivityReadMethods(prisma),
    ...createBranchMetricEventEvidenceMethods(prisma),
    close: async () => {
      storePerfSampler.stop();
      staleSessionSweep?.stop();
      await queue.drain();
      await prisma.disconnect().catch(() => undefined);
      await db.close();
    },
  };

  return database;
}
