import type {
  DesktopClaudeCodeComponentTelemetryInput,
  DesktopClaudeCodeDropCounterInput,
  DesktopClaudeCodeSessionTelemetryInput,
} from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import { DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_COMPONENTS_PER_REQUEST } from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import type { DesktopPrismaReadClient } from "../database/prisma-client.js";
import { usdDecimalText } from "./claude-code-telemetry-decimal.js";
import {
  loadSessionActiveTime,
  loadSessionIdentity,
  loadSessionLinesOfCode,
} from "./claude-code-telemetry-measures.js";
import { loadSessionPlugins } from "./claude-code-telemetry-plugins.js";
import { loadTranscriptAttributionJudge } from "./claude-code-telemetry-transcript-attribution.js";

export type ClaudeCodeSignalFamiliesRecorded = {
  costEvent: boolean;
  apiRequest: boolean;
  errorEvent: boolean;
  permissionEvent: boolean;
  permissionModeChange: boolean;
  mcpServerConnection: boolean;
  toolResult: boolean;
  llmRequest: boolean;
  authEvent: boolean;
  pluginEvent: boolean;
  sessionStart: boolean;
  activeTime: boolean;
  linesOfCode: boolean;
  sessionIdentity: boolean;
};

export async function loadSignalFamiliesRecorded(
  client: DesktopPrismaReadClient
): Promise<ClaudeCodeSignalFamiliesRecorded> {
  const [
    costEvent,
    apiRequest,
    errorEvent,
    permissionEvent,
    permissionModeChange,
    mcpServerConnection,
    toolResult,
    llmRequest,
    authEvent,
    pluginEvent,
    sessionStart,
    activeTime,
    linesOfCode,
    sessionIdentity,
  ] = await Promise.all([
    client.claudeCodeCostEvent.findFirst({ select: { id: true } }),
    client.claudeCodeApiRequest.findFirst({ select: { id: true } }),
    client.claudeCodeErrorEvent.findFirst({ select: { id: true } }),
    client.claudeCodePermissionEvent.findFirst({ select: { id: true } }),
    client.claudeCodePermissionModeChange.findFirst({ select: { id: true } }),
    client.claudeCodeMcpServerConnection.findFirst({ select: { id: true } }),
    client.claudeCodeToolResult.findFirst({ select: { id: true } }),
    client.claudeCodeLlmRequest.findFirst({ select: { id: true } }),
    client.claudeCodeAuthEvent.findFirst({ select: { id: true } }),
    client.claudeCodePluginEvent.findFirst({ select: { id: true } }),
    client.claudeCodeSessionStart.findFirst({ select: { id: true } }),
    client.claudeCodeActiveTime.findFirst({ select: { id: true } }),
    client.claudeCodeLinesOfCode.findFirst({ select: { id: true } }),
    client.claudeCodeSessionIdentity.findFirst({ select: { sessionId: true } }),
  ]);
  return {
    costEvent: costEvent !== null,
    apiRequest: apiRequest !== null,
    errorEvent: errorEvent !== null,
    permissionEvent: permissionEvent !== null,
    permissionModeChange: permissionModeChange !== null,
    mcpServerConnection: mcpServerConnection !== null,
    toolResult: toolResult !== null,
    llmRequest: llmRequest !== null,
    authEvent: authEvent !== null,
    pluginEvent: pluginEvent !== null,
    sessionStart: sessionStart !== null,
    activeTime: activeTime !== null,
    linesOfCode: linesOfCode !== null,
    sessionIdentity: sessionIdentity !== null,
  };
}

export type ClaudeCodeDropCounterSnapshot = {
  counters: DesktopClaudeCodeDropCounterInput[];
  undelivered: boolean;
};

export async function loadClaudeCodeDropCounters(
  client: DesktopPrismaReadClient
): Promise<ClaudeCodeDropCounterSnapshot> {
  const rows = await client.claudeCodeSignalDrop.findMany({
    orderBy: [{ harness: "asc" }, { reason: "asc" }],
  });
  let undelivered = false;
  const counters: DesktopClaudeCodeDropCounterInput[] = [];
  for (const row of rows) {
    if (row.droppedCount !== row.syncedCount) {
      undelivered = true;
    }
    counters.push({
      harness: row.harness,
      reason: row.reason,
      droppedCount: row.droppedCount.toString(),
      firstObservedAt: row.firstObservedAt,
      lastObservedAt: row.lastObservedAt,
    });
  }
  return { counters, undelivered };
}

function countIfRecorded(recorded: boolean, count: number): number | undefined {
  return recorded ? count : undefined;
}

export type ClaudeCodeSessionRollup = {
  session: DesktopClaudeCodeSessionTelemetryInput;
  attributionDigest: string;
};

export async function buildClaudeCodeSessionRollup(
  client: DesktopPrismaReadClient,
  input: {
    sessionId: string;
    harness: string;
    families: ClaudeCodeSignalFamiliesRecorded;
  }
): Promise<ClaudeCodeSessionRollup | null> {
  const { sessionId, harness, families } = input;
  const where = { sessionId };
  const [
    costEventCount,
    apiRequestCount,
    errorEventCount,
    permissionEventCount,
    permissionModeChangeCount,
    mcpServerConnectionCount,
    toolResultCount,
    llmRequestCount,
    authEventCount,
    pluginEventCount,
    sessionStartRowCount,
  ] = await Promise.all([
    client.claudeCodeCostEvent.count({ where }),
    client.claudeCodeApiRequest.count({ where }),
    client.claudeCodeErrorEvent.count({ where }),
    client.claudeCodePermissionEvent.count({ where }),
    client.claudeCodePermissionModeChange.count({ where }),
    client.claudeCodeMcpServerConnection.count({ where }),
    client.claudeCodeToolResult.count({ where }),
    client.claudeCodeLlmRequest.count({ where }),
    client.claudeCodeAuthEvent.count({ where }),
    client.claudeCodePluginEvent.count({ where }),
    client.claudeCodeSessionStart.count({ where }),
  ]);

  const [costAggregate, apiAggregate, costWindow, sessionStartAggregate] =
    await Promise.all([
      client.claudeCodeCostEvent.aggregate({
        where,
        _sum: { costUsd: true },
      }),
      client.claudeCodeApiRequest.aggregate({
        where,
        _sum: { costUsdMicros: true },
      }),
      client.claudeCodeCostEvent.aggregate({
        where,
        _min: { observedAt: true },
        _max: { observedAt: true },
      }),
      client.claudeCodeSessionStart.aggregate({
        where,
        _sum: { sessionCount: true },
      }),
    ]);

  const { components, truncated, attributionDigest } =
    await loadSessionComponents(client, sessionId);

  const [activeTime, linesOfCode, identity, plugins] = await Promise.all([
    loadSessionActiveTime(client, sessionId),
    loadSessionLinesOfCode(client, sessionId),
    loadSessionIdentity(client, sessionId),
    loadSessionPlugins(client, sessionId),
  ]);

  const totalRows =
    costEventCount +
    apiRequestCount +
    errorEventCount +
    permissionEventCount +
    permissionModeChangeCount +
    mcpServerConnectionCount +
    toolResultCount +
    llmRequestCount +
    authEventCount +
    pluginEventCount +
    sessionStartRowCount +
    activeTime.rows.length +
    linesOfCode.rows.length +
    (identity === undefined ? 0 : 1);
  if (totalRows === 0) {
    return null;
  }

  const apiCostMicros = apiAggregate._sum.costUsdMicros;
  const session: DesktopClaudeCodeSessionTelemetryInput = {
    externalSessionId: sessionId,
    harness,
    costEventCount: countIfRecorded(families.costEvent, costEventCount),
    apiRequestCount: countIfRecorded(families.apiRequest, apiRequestCount),
    errorEventCount: countIfRecorded(families.errorEvent, errorEventCount),
    permissionEventCount: countIfRecorded(
      families.permissionEvent,
      permissionEventCount
    ),
    permissionModeChangeCount: countIfRecorded(
      families.permissionModeChange,
      permissionModeChangeCount
    ),
    mcpServerConnectionCount: countIfRecorded(
      families.mcpServerConnection,
      mcpServerConnectionCount
    ),
    toolResultCount: countIfRecorded(families.toolResult, toolResultCount),
    llmRequestCount: countIfRecorded(families.llmRequest, llmRequestCount),
    authEventCount: countIfRecorded(families.authEvent, authEventCount),
    pluginEventCount: countIfRecorded(families.pluginEvent, pluginEventCount),
    sessionStartCount: families.sessionStart
      ? representableCount(sessionStartAggregate._sum.sessionCount)
      : undefined,
    costEventUsd: usdDecimalText(costAggregate._sum.costUsd),
    apiRequestCostUsdMicros:
      apiCostMicros === null ? undefined : apiCostMicros.toString(),
    observedFrom: costWindow._min.observedAt ?? undefined,
    observedTo: costWindow._max.observedAt ?? undefined,
    components,
    ...(truncated ? { componentsTruncated: true } : {}),
    ...(families.activeTime ? { activeTime: activeTime.rows } : {}),
    ...(families.activeTime && activeTime.truncated
      ? { activeTimeTruncated: true }
      : {}),
    ...(families.linesOfCode ? { linesOfCode: linesOfCode.rows } : {}),
    ...(families.linesOfCode && linesOfCode.truncated
      ? { linesOfCodeTruncated: true }
      : {}),
    ...(families.sessionIdentity ? { identity: identity ?? {} } : {}),
    ...(families.pluginEvent ? { plugins: plugins.rows } : {}),
    ...(families.pluginEvent && plugins.truncated
      ? { pluginsTruncated: true }
      : {}),
  };
  return { session, attributionDigest };
}

async function loadSessionComponents(
  client: DesktopPrismaReadClient,
  sessionId: string
): Promise<{
  components: DesktopClaudeCodeComponentTelemetryInput[];
  truncated: boolean;
  attributionDigest: string;
}> {
  const groupedPromise = client.claudeCodeCostEvent.groupBy({
    by: [
      "attributionKey",
      "attributionSource",
      "agentName",
      "skillName",
      "pluginName",
      "marketplaceName",
      "mcpServerName",
      "mcpToolName",
      "querySource",
      "speed",
      "effort",
    ],
    where: { sessionId },
    _count: { _all: true },
    _sum: { costUsd: true },
    orderBy: [{ _sum: { costUsd: "desc" } }, { attributionKey: "asc" }],
    take: DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_COMPONENTS_PER_REQUEST + 1,
  });
  const [grouped, { judge, attributionDigest }] = await Promise.all([
    groupedPromise,
    loadTranscriptAttributionJudge(client, sessionId),
  ]);
  const truncated =
    grouped.length > DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_COMPONENTS_PER_REQUEST;
  const components = grouped
    .slice(0, DESKTOP_CLAUDE_CODE_TELEMETRY_MAX_COMPONENTS_PER_REQUEST)
    .map((row) => ({
      attributionKey: row.attributionKey,
      attributionSource: row.attributionSource,
      agentName: row.agentName ?? undefined,
      skillName: row.skillName ?? undefined,
      pluginName: row.pluginName ?? undefined,
      mcpServerName: row.mcpServerName ?? undefined,
      mcpToolName: row.mcpToolName ?? undefined,
      querySource: row.querySource ?? undefined,
      speed: row.speed ?? undefined,
      effort: row.effort ?? undefined,
      costEventCount: row._count._all,
      costUsd: usdDecimalText(row._sum.costUsd),
      marketplaceName: row.marketplaceName ?? undefined,
      ...judge?.(row),
    }));
  return { components, truncated, attributionDigest };
}

function representableCount(value: bigint | null): number | undefined {
  if (value === null || value < 0n || value > MAX_WIRE_COUNT) {
    return undefined;
  }
  return Number(value);
}

const MAX_WIRE_COUNT = 2_147_483_647n;
