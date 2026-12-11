import {
  DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
  type DesktopClaudeCodeDropCounterInput,
} from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import type {
  ClaudeCodeTelemetryPendingSession,
  ClaudeCodeTelemetrySyncStore,
} from "../agent-sync/claude-code-telemetry-sync-service.js";
import { effectiveDataRevision } from "../collectors/engine/effective-data-revision.js";
import { loadClaudeCodeTelemetryCandidates } from "../otel/claude-code-telemetry-candidates.js";
import type { ClaudeCodeDropCounterSnapshot } from "../otel/claude-code-telemetry-rollup.js";
import {
  buildClaudeCodeSessionRollup,
  loadClaudeCodeDropCounters,
  loadSignalFamiliesRecorded,
} from "../otel/claude-code-telemetry-rollup.js";
import { yieldDbHostLoop } from "./db-host/yield-db-host-loop.js";
import type { DesktopPrisma } from "./prisma-client.js";

const UNKNOWN_HARNESS = "unknown";

export function createClaudeCodeTelemetrySyncDelegates(
  prisma: Pick<DesktopPrisma, "read" | "write">,
  now: () => string = () => new Date().toISOString()
) {
  const store = createClaudeCodeTelemetrySyncStore(prisma, now);
  return {
    loadClaudeCodeTelemetryPendingSessions: (
      sourceKey: string,
      limit: number
    ) => store.loadPendingSessions(sourceKey, limit),
    loadClaudeCodeTelemetryDropCounters: () => store.loadDropCounters(),
    markClaudeCodeTelemetryDropCountersDelivered: (
      counters: readonly DesktopClaudeCodeDropCounterInput[]
    ) => store.markDropCountersDelivered(counters),
    recordClaudeCodeTelemetryDelivered: (
      sourceKey: string,
      sessionId: string,
      observedTo: string,
      attributionDigest: string | null
    ) =>
      store.recordDelivered(
        sourceKey,
        sessionId,
        observedTo,
        attributionDigest
      ),
    recordClaudeCodeTelemetryRejection: (
      sourceKey: string,
      sessionId: string
    ) => store.recordRejection(sourceKey, sessionId),
    recordClaudeCodeTelemetrySessionAbsent: (
      sourceKey: string,
      sessionId: string
    ) => store.recordSessionAbsent(sourceKey, sessionId),
    recordClaudeCodeTelemetryAbandoned: (
      sourceKey: string,
      sessionId: string,
      observedTo: string,
      reason: string
    ) => store.recordAbandoned(sourceKey, sessionId, observedTo, reason),
  };
}

export function createClaudeCodeTelemetrySyncStore(
  prisma: Pick<DesktopPrisma, "read" | "write">,
  now: () => string = () => new Date().toISOString()
): ClaudeCodeTelemetrySyncStore {
  return {
    async loadPendingSessions(
      sourceKey: string,
      limit: number
    ): Promise<ClaudeCodeTelemetryPendingSession[]> {
      return await prisma.read(async (client) => {
        await yieldDbHostLoop();
        const candidates = await loadClaudeCodeTelemetryCandidates(
          client,
          sourceKey,
          limit
        );
        await yieldDbHostLoop();
        if (candidates.length === 0) {
          return [];
        }
        const families = await loadSignalFamiliesRecorded(client);
        const sessions = await client.session.findMany({
          where: { id: { in: candidates.map((c) => c.sessionId) } },
          select: { id: true, harness: true },
        });
        const harnessById = new Map(
          sessions.map((row) => [row.id, row.harness ?? UNKNOWN_HARNESS])
        );
        const pending: ClaudeCodeTelemetryPendingSession[] = [];
        for (const candidate of candidates) {
          await yieldDbHostLoop();
          const rollup = await buildClaudeCodeSessionRollup(client, {
            sessionId: candidate.sessionId,
            harness: harnessById.get(candidate.sessionId) ?? UNKNOWN_HARNESS,
            families,
          });
          if (!rollup) {
            continue;
          }
          pending.push({
            sessionId: candidate.sessionId,
            session: rollup.session,
            observedTo: candidate.latestObservedAt,
            attributionDigest: rollup.attributionDigest,
          });
        }
        return pending;
      });
    },

    async loadDropCounters(): Promise<ClaudeCodeDropCounterSnapshot> {
      return await prisma.read((client) => loadClaudeCodeDropCounters(client));
    },

    async markDropCountersDelivered(counters) {
      if (counters.length === 0) {
        return;
      }
      await prisma.write(async (client) => {
        for (const counter of counters) {
          await client.claudeCodeSignalDrop.updateMany({
            where: { harness: counter.harness, reason: counter.reason },
            data: { syncedCount: BigInt(counter.droppedCount) },
          });
        }
      });
    },

    async recordDelivered(sourceKey, sessionId, observedTo, attributionDigest) {
      const updatedAt = now();
      await prisma.write((client) =>
        client.claudeCodeTelemetrySyncCursor.upsert({
          where: { sourceKey_sessionId: { sourceKey, sessionId } },
          create: {
            sourceKey,
            sessionId,
            syncedObservedTo: observedTo,
            dataRevision: effectiveDataRevision(),
            deliveredProtocolVersion:
              DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
            deliveredAttributionDigest: attributionDigest,
            updatedAt,
          },
          update: {
            syncedObservedTo: observedTo,
            rejectedAttempts: 0,
            deferredAttempts: 0,
            lastError: null,
            dataRevision: effectiveDataRevision(),
            deliveredProtocolVersion:
              DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
            deliveredAttributionDigest: attributionDigest,
            updatedAt,
          },
        })
      );
    },

    async recordSessionAbsent(sourceKey, sessionId) {
      const updatedAt = now();
      const row = await prisma.write((client) =>
        client.claudeCodeTelemetrySyncCursor.upsert({
          where: { sourceKey_sessionId: { sourceKey, sessionId } },
          create: {
            sourceKey,
            sessionId,
            syncedObservedTo: "",
            deferredAttempts: 1,
            dataRevision: effectiveDataRevision(),
            updatedAt,
          },
          update: { deferredAttempts: { increment: 1 }, updatedAt },
          select: { deferredAttempts: true },
        })
      );
      return row.deferredAttempts;
    },

    async recordRejection(sourceKey, sessionId) {
      const updatedAt = now();
      const row = await prisma.write((client) =>
        client.claudeCodeTelemetrySyncCursor.upsert({
          where: { sourceKey_sessionId: { sourceKey, sessionId } },
          create: {
            sourceKey,
            sessionId,
            syncedObservedTo: "",
            rejectedAttempts: 1,
            dataRevision: effectiveDataRevision(),
            updatedAt,
          },
          update: { rejectedAttempts: { increment: 1 }, updatedAt },
          select: { rejectedAttempts: true },
        })
      );
      return row.rejectedAttempts;
    },

    async recordAbandoned(sourceKey, sessionId, observedTo, reason) {
      const updatedAt = now();
      await prisma.write((client) =>
        client.claudeCodeTelemetrySyncCursor.upsert({
          where: { sourceKey_sessionId: { sourceKey, sessionId } },
          create: {
            sourceKey,
            sessionId,
            syncedObservedTo: observedTo,
            lastError: reason,
            dataRevision: effectiveDataRevision(),
            updatedAt,
          },
          update: {
            syncedObservedTo: observedTo,
            lastError: reason,
            rejectedAttempts: 0,
            deferredAttempts: 0,
            dataRevision: effectiveDataRevision(),
            updatedAt,
          },
        })
      );
    },
  };
}
