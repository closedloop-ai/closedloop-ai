import {
  DesktopClaudeCodeTelemetrySyncAckReason as AckReason,
  type DesktopClaudeCodeTelemetrySyncAckReason,
  type DesktopClaudeCodeTelemetrySyncResponse,
  desktopClaudeCodeTelemetrySyncRequestSchema,
  isSupportedDesktopClaudeCodeTelemetrySyncProtocolVersion,
} from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import { Result, Status, type StatusCode } from "@repo/api/src/types/result";
import { type TransactionClient, withDb } from "@repo/database";
import { computeTargetsService } from "@/app/compute-targets/service";
import {
  type RecordWriteInTransaction,
  writeRecorded,
} from "@/lib/record-write-in-transaction";

type DesktopClaudeCodeTelemetrySyncInput = {
  clerkUserId: string | null;
  computeTargetId: string;
  organizationId: string;
  rawBody: unknown;
  userId: string;
};

export type DesktopClaudeCodeTelemetrySyncFailure = {
  reason: StatusCode | DesktopClaudeCodeTelemetrySyncAckReason;
};

async function sync(
  input: DesktopClaudeCodeTelemetrySyncInput,
  recordWrite?: RecordWriteInTransaction<DesktopClaudeCodeTelemetrySyncResponse>
): Promise<
  Result<
    DesktopClaudeCodeTelemetrySyncResponse,
    DesktopClaudeCodeTelemetrySyncFailure
  >
> {
  const target = await computeTargetsService.findOwnedDeviceById(
    input.computeTargetId,
    input.organizationId,
    input.userId
  );
  if (!target) {
    return Result.err({ reason: Status.Forbidden });
  }

  const parsed = desktopClaudeCodeTelemetrySyncRequestSchema.safeParse(
    input.rawBody
  );
  if (!parsed.success) {
    return Result.err({ reason: AckReason.ValidationFailed });
  }
  if (
    !isSupportedDesktopClaudeCodeTelemetrySyncProtocolVersion(
      parsed.data.protocolVersion
    )
  ) {
    return Result.err({ reason: AckReason.ProtocolUnsupported });
  }

  const written = await writeRecorded(
    recordWrite,
    () =>
      withDb((db) => writeTelemetry(db, input.computeTargetId, parsed.data)),
    (response) => response
  );
  return Result.ok(written);
}

type ParsedRequest = ReturnType<
  typeof desktopClaudeCodeTelemetrySyncRequestSchema.parse
>;
type ParsedSession = NonNullable<
  ReturnType<
    typeof desktopClaudeCodeTelemetrySyncRequestSchema.parse
  >["session"]
>;
type ParsedDropCounters = ReturnType<
  typeof desktopClaudeCodeTelemetrySyncRequestSchema.parse
>["dropCounters"];

function telemetryColumns(session: ParsedSession) {
  return {
    costEventCount: session.costEventCount ?? null,
    apiRequestCount: session.apiRequestCount ?? null,
    errorEventCount: session.errorEventCount ?? null,
    permissionEventCount: session.permissionEventCount ?? null,
    permissionModeChangeCount: session.permissionModeChangeCount ?? null,
    mcpServerConnectionCount: session.mcpServerConnectionCount ?? null,
    toolResultCount: session.toolResultCount ?? null,
    llmRequestCount: session.llmRequestCount ?? null,
    authEventCount: session.authEventCount ?? null,
    pluginEventCount: session.pluginEventCount ?? null,
    sessionStartCount: session.sessionStartCount ?? null,
    costEventUsd: session.costEventUsd ?? null,
    apiRequestCostUsdMicros:
      session.apiRequestCostUsdMicros === undefined
        ? null
        : BigInt(session.apiRequestCostUsdMicros),
    observedFrom: parseInstant(session.observedFrom),
    observedTo: parseInstant(session.observedTo),
    componentsTruncated: session.componentsTruncated === true,
  };
}

function breakdownColumns(session: ParsedSession) {
  return {
    ...(session.activeTime === undefined
      ? {}
      : {
          activeTimeRecorded: true,
          activeTimeTruncated: session.activeTimeTruncated === true,
        }),
    ...(session.linesOfCode === undefined
      ? {}
      : {
          linesOfCodeRecorded: true,
          linesOfCodeTruncated: session.linesOfCodeTruncated === true,
        }),
    ...(session.plugins === undefined
      ? {}
      : {
          pluginsRecorded: true,
          pluginsTruncated: isPluginSlicePartial(session),
        }),
    ...identityColumns(session.identity),
  };
}

function identityColumns(identity: ParsedSession["identity"]) {
  if (!identity) {
    return {};
  }
  return {
    identityRecorded: true,
    identityOrganizationId: identity.organizationId ?? null,
    identitySource: identity.identitySource ?? null,
    identityTerminalType: identity.terminalType ?? null,
    identityAppVersion: identity.appVersion ?? null,
    identityAppEntrypoint: identity.appEntrypoint ?? null,
  };
}

function parseInstant(value: string | undefined): Date | null {
  if (!value) {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

async function persistDropCounters(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  computeTargetId: string,
  counters: ParsedDropCounters
): Promise<number> {
  let recorded = 0;
  for (const counter of counters) {
    const firstObservedAt = parseInstant(counter.firstObservedAt);
    const lastObservedAt = parseInstant(counter.lastObservedAt);
    if (!(firstObservedAt && lastObservedAt)) {
      continue;
    }
    const droppedCount = BigInt(counter.droppedCount);
    await db.claudeCodeSignalDropCounter.upsert({
      where: {
        computeTargetId_harness_reason: {
          computeTargetId,
          harness: counter.harness,
          reason: counter.reason,
        },
      },
      create: {
        computeTargetId,
        harness: counter.harness,
        reason: counter.reason,
        droppedCount,
        firstObservedAt,
        lastObservedAt,
      },
      update: {
        droppedCount,
        firstObservedAt,
        lastObservedAt,
        lastSyncedAt: new Date(),
      },
      select: { id: true },
    });
    recorded += 1;
  }
  return recorded;
}

async function replaceComponents(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  artifactId: string,
  components: ParsedSession["components"],
  options: { truncated: boolean }
): Promise<void> {
  for (const component of components) {
    const fields = {
      attributionSource: component.attributionSource,
      agentName: component.agentName ?? null,
      skillName: component.skillName ?? null,
      pluginName: component.pluginName ?? null,
      mcpServerName: component.mcpServerName ?? null,
      mcpToolName: component.mcpToolName ?? null,
      querySource: component.querySource ?? null,
      speed: component.speed ?? null,
      effort: component.effort ?? null,
      costEventCount: component.costEventCount,
      costUsd: component.costUsd ?? null,
    };
    const provenance = {
      ...(component.marketplaceName === undefined
        ? {}
        : { marketplaceName: component.marketplaceName }),
      ...(component.agentTranscriptAttribution === undefined
        ? {}
        : { agentTranscriptAttribution: component.agentTranscriptAttribution }),
      ...(component.skillTranscriptAttribution === undefined
        ? {}
        : { skillTranscriptAttribution: component.skillTranscriptAttribution }),
    };
    await db.claudeCodeComponentTelemetry.upsert({
      where: {
        artifactId_attributionKey: {
          artifactId,
          attributionKey: component.attributionKey,
        },
      },
      create: {
        artifactId,
        attributionKey: component.attributionKey,
        ...fields,
        ...provenance,
      },
      update: { ...fields, ...provenance, lastSyncedAt: new Date() },
      select: { id: true },
    });
  }
  if (options.truncated) {
    return;
  }
  await db.claudeCodeComponentTelemetry.deleteMany({
    where: {
      artifactId,
      attributionKey: {
        notIn: components.map((component) => component.attributionKey),
      },
    },
  });
}

async function replaceActiveTime(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  artifactId: string,
  rows: ParsedSession["activeTime"],
  options: { truncated: boolean }
): Promise<void> {
  if (rows === undefined) {
    return;
  }
  for (const row of rows) {
    await db.claudeCodeActiveTimeTelemetry.upsert({
      where: {
        artifactId_activityType: { artifactId, activityType: row.activityType },
      },
      create: {
        artifactId,
        activityType: row.activityType,
        seconds: row.seconds,
      },
      update: { seconds: row.seconds, lastSyncedAt: new Date() },
      select: { id: true },
    });
  }
  if (options.truncated) {
    return;
  }
  await db.claudeCodeActiveTimeTelemetry.deleteMany({
    where: {
      artifactId,
      activityType: { notIn: rows.map((row) => row.activityType) },
    },
  });
}

async function replaceLinesOfCode(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  artifactId: string,
  rows: ParsedSession["linesOfCode"],
  options: { truncated: boolean }
): Promise<void> {
  if (rows === undefined) {
    return;
  }
  for (const row of rows) {
    const lineCount = BigInt(row.lineCount);
    await db.claudeCodeLinesOfCodeTelemetry.upsert({
      where: {
        artifactId_model_changeType: {
          artifactId,
          model: row.model,
          changeType: row.changeType,
        },
      },
      create: {
        artifactId,
        model: row.model,
        changeType: row.changeType,
        lineCount,
      },
      update: { lineCount, lastSyncedAt: new Date() },
      select: { id: true },
    });
  }
  if (options.truncated) {
    return;
  }
  await db.claudeCodeLinesOfCodeTelemetry.deleteMany({
    where: {
      artifactId,
      NOT: rows.map((row) => ({
        model: row.model,
        changeType: row.changeType,
      })),
    },
  });
}

export const desktopClaudeCodeTelemetrySyncService = { sync };

async function writeTelemetry(
  db: TransactionClient,
  computeTargetId: string,
  payload: ParsedRequest
): Promise<DesktopClaudeCodeTelemetrySyncResponse> {
  const { session, dropCounters, protocolVersion } = payload;
  const dropCountersRecorded = await persistDropCounters(
    db,
    computeTargetId,
    dropCounters
  );

  if (!session) {
    return {
      accepted: true,
      protocolVersion,
      dropCountersRecorded,
    } satisfies DesktopClaudeCodeTelemetrySyncResponse;
  }

  const sessionRow = await db.sessionDetail.findUnique({
    where: {
      computeTargetId_externalSessionId: {
        computeTargetId,
        externalSessionId: session.externalSessionId,
      },
    },
    select: { artifactId: true },
  });

  if (!sessionRow) {
    return {
      accepted: false,
      protocolVersion,
      externalSessionId: session.externalSessionId,
      dropCountersRecorded,
      reason: AckReason.SessionNotFound,
    } satisfies DesktopClaudeCodeTelemetrySyncResponse;
  }

  const artifactId = sessionRow.artifactId;
  await db.claudeCodeSessionTelemetry.upsert({
    where: { artifactId },
    create: {
      artifactId,
      harness: session.harness,
      protocolVersion,
      ...telemetryColumns(session),
      ...breakdownColumns(session),
    },
    update: {
      harness: session.harness,
      protocolVersion,
      ...telemetryColumns(session),
      ...breakdownColumns(session),
      lastSyncedAt: new Date(),
    },
    select: { artifactId: true },
  });

  const components = session.components ?? [];
  await replaceComponents(db, artifactId, components, {
    truncated: session.componentsTruncated === true,
  });
  await replaceActiveTime(db, artifactId, session.activeTime, {
    truncated: session.activeTimeTruncated === true,
  });
  await replaceLinesOfCode(db, artifactId, session.linesOfCode, {
    truncated: session.linesOfCodeTruncated === true,
  });
  await replacePlugins(db, artifactId, session.plugins, {
    truncated: isPluginSlicePartial(session),
  });

  return {
    accepted: true,
    protocolVersion,
    externalSessionId: session.externalSessionId,
    componentsRecorded: components.length,
    dropCountersRecorded,
  } satisfies DesktopClaudeCodeTelemetrySyncResponse;
}

function isPluginSlicePartial(session: ParsedSession): boolean {
  return (
    session.pluginsTruncated === true ||
    (session.plugins?.some((plugin) => plugin === undefined) ?? false)
  );
}

async function replacePlugins(
  db: Parameters<Parameters<typeof withDb>[0]>[0],
  artifactId: string,
  plugins: ParsedSession["plugins"],
  options: { truncated: boolean }
): Promise<void> {
  if (plugins === undefined) {
    return;
  }
  const rows = plugins.filter((plugin) => plugin !== undefined);
  for (const row of rows) {
    const fields = {
      ...(row.pluginName === undefined ? {} : { pluginName: row.pluginName }),
      ...(row.pluginVersion === undefined
        ? {}
        : { pluginVersion: row.pluginVersion }),
      ...(row.marketplaceName === undefined
        ? {}
        : { marketplaceName: row.marketplaceName }),
    };
    await db.claudeCodePluginTelemetry.upsert({
      where: {
        artifactId_pluginKey: { artifactId, pluginKey: row.pluginKey },
      },
      create: {
        artifactId,
        pluginKey: row.pluginKey,
        pluginName: null,
        pluginVersion: null,
        marketplaceName: null,
        ...fields,
      },
      update: { ...fields, lastSyncedAt: new Date() },
      select: { id: true },
    });
  }
  if (options.truncated) {
    return;
  }
  await db.claudeCodePluginTelemetry.deleteMany({
    where: {
      artifactId,
      pluginKey: { notIn: rows.map((row) => row.pluginKey) },
    },
  });
}
