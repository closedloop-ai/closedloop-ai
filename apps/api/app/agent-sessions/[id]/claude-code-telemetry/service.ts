import { Harness } from "@repo/api/src/types/agent-component";
import {
  type ClaudeCodeActiveTimeReading,
  type ClaudeCodeComponentReading,
  type ClaudeCodeCostReading,
  ClaudeCodeCostSource,
  ClaudeCodeCostUnit,
  type ClaudeCodeDropCounterReading,
  type ClaudeCodeIdentityReading,
  type ClaudeCodeLinesOfCodeReading,
  type ClaudeCodeSignalReadings,
  ClaudeCodeTelemetryAvailability,
  type ClaudeCodeTelemetryResponse,
  signalReadingOf,
  unrecordedSignal,
} from "@repo/api/src/types/claude-code-telemetry";
import { withDb } from "@repo/database";

type ClaudeCodeTelemetryQuery = {
  id: string;
  organizationId: string;
};

function availabilityOf(
  harness: string,
  hasRow: boolean
): ClaudeCodeTelemetryAvailability {
  if (hasRow) {
    return ClaudeCodeTelemetryAvailability.Recorded;
  }
  if (harness !== Harness.Claude) {
    return ClaudeCodeTelemetryAvailability.AbsentByHarness;
  }
  return ClaudeCodeTelemetryAvailability.NotRecorded;
}

function noSignals(): ClaudeCodeSignalReadings {
  return {
    costEvents: unrecordedSignal(),
    apiRequests: unrecordedSignal(),
    errorEvents: unrecordedSignal(),
    permissionEvents: unrecordedSignal(),
    permissionModeChanges: unrecordedSignal(),
    mcpServerConnections: unrecordedSignal(),
    toolResults: unrecordedSignal(),
    llmRequests: unrecordedSignal(),
    authEvents: unrecordedSignal(),
    pluginEvents: unrecordedSignal(),
    sessionStarts: unrecordedSignal(),
  };
}

function costReading(
  source: ClaudeCodeCostSource,
  unit: ClaudeCodeCostUnit,
  value: { toString(): string } | null
): ClaudeCodeCostReading | null {
  return value === null ? null : { source, unit, value: value.toString() };
}

async function findClaudeCodeTelemetry(
  query: ClaudeCodeTelemetryQuery
): Promise<ClaudeCodeTelemetryResponse | null> {
  return await withDb(async (db) => {
    const session = await db.sessionDetail.findFirst({
      where: {
        artifactId: query.id,
        artifact: { organizationId: query.organizationId },
      },
      select: {
        artifactId: true,
        computeTargetId: true,
        harness: true,
        estimatedCost: true,
        authoritativeCostUsd: true,
        claudeCodeTelemetry: true,
      },
    });
    if (!session) {
      return null;
    }

    const rollup = session.claudeCodeTelemetry;
    const [components, drops, activeTimeRows, linesOfCodeRows] =
      await Promise.all([
        rollup
          ? db.claudeCodeComponentTelemetry.findMany({
              where: { artifactId: session.artifactId },
              orderBy: [{ costEventCount: "desc" }, { attributionKey: "asc" }],
              take: CLAUDE_CODE_TELEMETRY_MAX_COMPONENTS_READ + 1,
            })
          : Promise.resolve([]),
        db.claudeCodeSignalDropCounter.findMany({
          where: {
            computeTargetId: session.computeTargetId,
            harness: session.harness,
          },
          orderBy: [{ reason: "asc" }],
        }),
        rollup
          ? db.claudeCodeActiveTimeTelemetry.findMany({
              where: { artifactId: session.artifactId },
              orderBy: [{ seconds: "desc" }, { activityType: "asc" }],
              take: CLAUDE_CODE_TELEMETRY_MAX_ACTIVE_TIME_READ + 1,
            })
          : Promise.resolve([]),
        rollup
          ? db.claudeCodeLinesOfCodeTelemetry.findMany({
              where: { artifactId: session.artifactId },
              orderBy: [{ model: "asc" }, { changeType: "asc" }],
              take: CLAUDE_CODE_TELEMETRY_MAX_LINES_OF_CODE_READ + 1,
            })
          : Promise.resolve([]),
      ]);

    const dropReadings: ClaudeCodeDropCounterReading[] = drops.map((row) => ({
      harness: row.harness,
      reason: row.reason,
      droppedCount: row.droppedCount.toString(),
      firstObservedAt: row.firstObservedAt.toISOString(),
      lastObservedAt: row.lastObservedAt.toISOString(),
    }));

    const costs = collectCosts(session, rollup);
    const componentReadings: ClaudeCodeComponentReading[] = components
      .slice(0, CLAUDE_CODE_TELEMETRY_MAX_COMPONENTS_READ)
      .map((row) => ({
        attributionKey: row.attributionKey,
        attributionSource: row.attributionSource,
        agentName: row.agentName,
        skillName: row.skillName,
        pluginName: row.pluginName,
        mcpServerName: row.mcpServerName,
        mcpToolName: row.mcpToolName,
        querySource: row.querySource,
        speed: row.speed,
        effort: row.effort,
        costEventCount: row.costEventCount,
        cost: costReading(
          ClaudeCodeCostSource.HarnessCostEvent,
          ClaudeCodeCostUnit.Usd,
          row.costUsd
        ),
      }));

    const componentsPartial =
      components.length > CLAUDE_CODE_TELEMETRY_MAX_COMPONENTS_READ;
    const activeTimePartial =
      activeTimeRows.length > CLAUDE_CODE_TELEMETRY_MAX_ACTIVE_TIME_READ;
    const linesOfCodePartial =
      linesOfCodeRows.length > CLAUDE_CODE_TELEMETRY_MAX_LINES_OF_CODE_READ;

    const activeTime = activeTimeReadingsOf(
      rollup,
      activeTimeRows.slice(0, CLAUDE_CODE_TELEMETRY_MAX_ACTIVE_TIME_READ)
    );
    const linesOfCode = linesOfCodeReadingsOf(
      rollup,
      linesOfCodeRows.slice(0, CLAUDE_CODE_TELEMETRY_MAX_LINES_OF_CODE_READ)
    );
    const identity = identityReadingOf(rollup);

    const anyDrops = dropReadings.some((row) => row.droppedCount !== "0");
    return {
      availability: availabilityOf(session.harness, rollup !== null),
      harness: session.harness,
      protocolVersion: rollup?.protocolVersion ?? null,
      observedFrom: rollup?.observedFrom?.toISOString() ?? null,
      observedTo: rollup?.observedTo?.toISOString() ?? null,
      signals: signalsOf(rollup),
      costs,
      components: componentReadings,
      activeTime,
      linesOfCode,
      identity,
      completeness: {
        complete:
          rollup !== null &&
          !anyDrops &&
          rollup.componentsTruncated === false &&
          rollup.activeTimeTruncated === false &&
          rollup.linesOfCodeTruncated === false,
        drops: dropReadings,
        componentsPartial:
          rollup?.componentsTruncated === true || componentsPartial,
        activeTimePartial:
          rollup?.activeTimeTruncated === true || activeTimePartial,
        linesOfCodePartial:
          rollup?.linesOfCodeTruncated === true || linesOfCodePartial,
      },
    } satisfies ClaudeCodeTelemetryResponse;
  });
}

function collectCosts(
  session: {
    estimatedCost: { toString(): string } | null;
    authoritativeCostUsd: { toString(): string } | null;
  },
  rollup: {
    costEventUsd: { toString(): string } | null;
    apiRequestCostUsdMicros: { toString(): string } | null;
  } | null
): ClaudeCodeCostReading[] {
  const candidates = [
    costReading(
      ClaudeCodeCostSource.DesktopEstimate,
      ClaudeCodeCostUnit.Usd,
      session.estimatedCost
    ),
    costReading(
      ClaudeCodeCostSource.HarnessResultEnvelope,
      ClaudeCodeCostUnit.Usd,
      session.authoritativeCostUsd
    ),
    costReading(
      ClaudeCodeCostSource.HarnessCostEvent,
      ClaudeCodeCostUnit.Usd,
      rollup?.costEventUsd ?? null
    ),
    costReading(
      ClaudeCodeCostSource.ProducerApiRequestMicros,
      ClaudeCodeCostUnit.UsdMicros,
      rollup?.apiRequestCostUsdMicros ?? null
    ),
  ];
  return candidates.filter(
    (reading): reading is ClaudeCodeCostReading => reading !== null
  );
}

function signalsOf(
  rollup: {
    costEventCount: number | null;
    apiRequestCount: number | null;
    errorEventCount: number | null;
    permissionEventCount: number | null;
    permissionModeChangeCount: number | null;
    mcpServerConnectionCount: number | null;
    toolResultCount: number | null;
    llmRequestCount: number | null;
    authEventCount: number | null;
    pluginEventCount: number | null;
    sessionStartCount: number | null;
  } | null
): ClaudeCodeSignalReadings {
  if (!rollup) {
    return noSignals();
  }
  return {
    costEvents: signalReadingOf(rollup.costEventCount),
    apiRequests: signalReadingOf(rollup.apiRequestCount),
    errorEvents: signalReadingOf(rollup.errorEventCount),
    permissionEvents: signalReadingOf(rollup.permissionEventCount),
    permissionModeChanges: signalReadingOf(rollup.permissionModeChangeCount),
    mcpServerConnections: signalReadingOf(rollup.mcpServerConnectionCount),
    toolResults: signalReadingOf(rollup.toolResultCount),
    llmRequests: signalReadingOf(rollup.llmRequestCount),
    authEvents: signalReadingOf(rollup.authEventCount),
    pluginEvents: signalReadingOf(rollup.pluginEventCount),
    sessionStarts: signalReadingOf(rollup.sessionStartCount),
  };
}

function activeTimeReadingsOf(
  rollup: { activeTimeRecorded: boolean } | null,
  rows: readonly { activityType: string; seconds: { toString(): string } }[]
): ClaudeCodeActiveTimeReading[] | null {
  if (rollup?.activeTimeRecorded !== true) {
    return null;
  }
  return rows.map((row) => ({
    activityType: row.activityType,
    seconds: row.seconds.toString(),
  }));
}

function linesOfCodeReadingsOf(
  rollup: { linesOfCodeRecorded: boolean } | null,
  rows: readonly {
    model: string;
    changeType: string;
    lineCount: { toString(): string };
  }[]
): ClaudeCodeLinesOfCodeReading[] | null {
  if (rollup?.linesOfCodeRecorded !== true) {
    return null;
  }
  return rows.map((row) => ({
    model: row.model,
    changeType: row.changeType,
    lineCount: row.lineCount.toString(),
  }));
}

function identityReadingOf(
  rollup: {
    identityRecorded: boolean;
    identityOrganizationId: string | null;
    identitySource: string | null;
    identityTerminalType: string | null;
    identityAppVersion: string | null;
    identityAppEntrypoint: string | null;
  } | null
): ClaudeCodeIdentityReading | null {
  if (rollup?.identityRecorded !== true) {
    return null;
  }
  return {
    organizationId: rollup.identityOrganizationId,
    identitySource: rollup.identitySource,
    terminalType: rollup.identityTerminalType,
    appVersion: rollup.identityAppVersion,
    appEntrypoint: rollup.identityAppEntrypoint,
  };
}

export const claudeCodeTelemetryReadService = { findClaudeCodeTelemetry };

const CLAUDE_CODE_TELEMETRY_MAX_COMPONENTS_READ = 500;

const CLAUDE_CODE_TELEMETRY_MAX_ACTIVE_TIME_READ = 100;

const CLAUDE_CODE_TELEMETRY_MAX_LINES_OF_CODE_READ = 300;
