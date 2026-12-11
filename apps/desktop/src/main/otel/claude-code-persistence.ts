import { z } from "zod";
import { effectiveDataRevision } from "../collectors/engine/effective-data-revision.js";
import { deterministicEventId } from "../database/deterministic-event-id.js";
import type { Prisma } from "../database/generated/client.js";
import { refreshOtelInvocationAttribution } from "../database/otel-invocation-attribution-refresh.js";
import type { DesktopPrisma } from "../database/prisma-client.js";
import {
  distinctCostEventSessionIds,
  rollUpSessionAuthoritativeCost,
} from "../database/session-authoritative-cost.js";
import {
  attributionKeyOf,
  attributionSourceOf,
} from "./claude-code-otel-attribution.js";
import {
  createActiveTimeOperation,
  createAuthEventOperation,
  createLinesOfCodeOperation,
  createLlmRequestOperation,
  createMcpServerConnectionOperation,
  createPluginEventOperation,
  createSessionIdentityOperation,
  createSessionStartOperation,
  createToolResultOperation,
} from "./claude-code-otel-capture-writes.js";
import { eventCorrelationColumns } from "./claude-code-otel-event-correlation.js";
import {
  type ClaudeCodeCostUsageSignal,
  type ClaudeCodeErrorEventSignal,
  type ClaudeCodeLlmRequestSignal,
  type ClaudeCodeOtelSignal,
  ClaudeCodeOtelSignalType,
  ClaudeCodeOtelTableName,
  ClaudeCodeOtelWarningSignalType,
  type ClaudeCodePermissionModeChangeSignal,
  claudeCodeOtelSignalTypeSchema,
  errorOccurrenceKeyOf,
  parseClaudeCodeOtelSignal,
} from "./claude-code-otel-signal-contract.js";

export type ClaudeCodeOtelPersistenceSummary = {
  accepted: number;
  rejected: number;
};

export const ClaudeCodeOtelPersistenceWarningKind = {
  ValidationFailed: "validation_failed",
  LlmRequestConflict: "llm_request_conflict",
} as const;
export type ClaudeCodeOtelPersistenceWarningKind =
  (typeof ClaudeCodeOtelPersistenceWarningKind)[keyof typeof ClaudeCodeOtelPersistenceWarningKind];

export type ClaudeCodeOtelPersistenceWarning = {
  kind: ClaudeCodeOtelPersistenceWarningKind;
  index: number;
  signalType: ClaudeCodeOtelWarningSignalType | null;
  issues: string[];
};

export type ClaudeCodeOtelPersistenceOptions = {
  warn?: (warning: ClaudeCodeOtelPersistenceWarning) => void;
  now?: () => string;
  log?: (message: string) => void;
};

export type PersistClaudeCodeOtelSignalsInput = {
  prisma: Pick<DesktopPrisma, "write">;
  events: unknown[];
};

export function isTokenUsageOtelSignal(signal: unknown): boolean {
  if (typeof signal !== "object" || signal === null || !("type" in signal)) {
    return false;
  }
  return signal.type === ClaudeCodeOtelSignalType.TokenUsage;
}

export async function persistClaudeCodeOtelSignals(
  input: PersistClaudeCodeOtelSignalsInput,
  options: ClaudeCodeOtelPersistenceOptions = {}
): Promise<ClaudeCodeOtelPersistenceSummary> {
  const accepted: ClaudeCodeOtelSignal[] = [];
  const acceptedIndexes: number[] = [];
  let rejected = 0;

  input.events.forEach((event, index) => {
    const result = parseClaudeCodeOtelSignal(event);
    if (result.success) {
      accepted.push(result.data);
      acceptedIndexes.push(index);
      return;
    }
    rejected += 1;
    options.warn?.({
      kind: ClaudeCodeOtelPersistenceWarningKind.ValidationFailed,
      index,
      signalType: readWarningSignalType(event),
      issues: summarizeIssues(result.error),
    });
  });

  if (accepted.length === 0) {
    return { accepted: 0, rejected };
  }

  const now = options.now?.() ?? new Date().toISOString();
  const costEventSessionIds = distinctCostEventSessionIds(
    accepted.filter(
      (event): event is ClaudeCodeCostUsageSignal =>
        event.type === ClaudeCodeOtelSignalType.CostUsage
    )
  );
  const preserved = await input.prisma.write((client) =>
    client.$transaction(async (tx) => {
      const conflicts = await writeAcceptedSignals(
        tx,
        accepted,
        acceptedIndexes,
        now,
        options
      );
      for (const sessionId of costEventSessionIds) {
        await rollUpSessionAuthoritativeCost(tx, sessionId, now);
        await refreshOtelInvocationAttribution(
          tx,
          sessionId,
          now,
          options.log ?? (() => undefined)
        );
      }
      return conflicts;
    })
  );

  return {
    accepted: accepted.length - preserved,
    rejected: rejected + preserved,
  };
}

async function writeAcceptedSignals(
  tx: Prisma.TransactionClient,
  accepted: readonly ClaudeCodeOtelSignal[],
  acceptedIndexes: readonly number[],
  now: string,
  options: ClaudeCodeOtelPersistenceOptions
): Promise<number> {
  let preserved = 0;
  for (const [position, event] of accepted.entries()) {
    if (event.type !== ClaudeCodeOtelSignalType.LlmRequest) {
      await createPersistenceOperation(tx, event, now);
      continue;
    }
    const written = await createLlmRequestOperation(tx, event, now);
    if (written > 0) {
      continue;
    }
    preserved += 1;
    options.warn?.({
      kind: ClaudeCodeOtelPersistenceWarningKind.LlmRequestConflict,
      index: acceptedIndexes[position] ?? position,
      signalType: ClaudeCodeOtelSignalType.LlmRequest,
      issues: [
        `a different llm_request row already holds trace ${event.traceId} span ${event.spanId}; the stored observation was preserved`,
      ],
    });
  }
  return preserved;
}

function createPersistenceOperation(
  client: Prisma.TransactionClient,
  event: Exclude<ClaudeCodeOtelSignal, ClaudeCodeLlmRequestSignal>,
  now: string
) {
  if (event.type === ClaudeCodeOtelSignalType.CostUsage) {
    return createCostEventOperation(client, event, now);
  }

  if (event.type === ClaudeCodeOtelSignalType.ErrorEvent) {
    return createErrorEventOperation(client, event, now);
  }

  if (event.type === ClaudeCodeOtelSignalType.PermissionModeChange) {
    return createPermissionModeChangeOperation(client, event, now);
  }

  if (event.type === ClaudeCodeOtelSignalType.McpServerConnection) {
    return createMcpServerConnectionOperation(client, event, now);
  }

  if (event.type === ClaudeCodeOtelSignalType.AuthEvent) {
    return createAuthEventOperation(client, event, now);
  }

  if (event.type === ClaudeCodeOtelSignalType.PluginEvent) {
    return createPluginEventOperation(client, event, now);
  }

  if (event.type === ClaudeCodeOtelSignalType.LinesOfCode) {
    return createLinesOfCodeOperation(client, event, now);
  }

  if (event.type === ClaudeCodeOtelSignalType.SessionStart) {
    return createSessionStartOperation(client, event, now);
  }

  if (event.type === ClaudeCodeOtelSignalType.ToolResult) {
    return createToolResultOperation(client, event, now);
  }

  if (event.type === ClaudeCodeOtelSignalType.ActiveTime) {
    return createActiveTimeOperation(client, event, now);
  }

  if (event.type === ClaudeCodeOtelSignalType.SessionIdentity) {
    return createSessionIdentityOperation(client, event, now);
  }

  if (event.type === ClaudeCodeOtelSignalType.PermissionDecision) {
    const detail = {
      decision: event.decision,
      source: event.source,
      toolUseId: event.toolUseId ?? null,
      ...eventCorrelationColumns(event),
    };
    return client.claudeCodePermissionEvent.upsert({
      where: {
        sessionId_toolName_observedAt: {
          sessionId: event.sessionId,
          toolName: event.toolName,
          observedAt: event.observedAt,
        },
      },
      create: {
        id: deterministicEventId(
          event.sessionId,
          ClaudeCodeOtelTableName.PermissionEvent,
          event.observedAt,
          event.toolName
        ),
        sessionId: event.sessionId,
        toolName: event.toolName,
        observedAt: event.observedAt,
        ...detail,
        dataRevision: effectiveDataRevision(),
        createdAt: now,
        updatedAt: now,
      },
      update: {
        ...detail,
        dataRevision: effectiveDataRevision(),
        updatedAt: now,
      },
    });
  }

  if (event.type === ClaudeCodeOtelSignalType.ApiRequest) {
    const detail = {
      tokensInput: event.inputTokens,
      tokensOutput: event.outputTokens,
      tokensCacheRead: event.cacheReadTokens,
      tokensCacheCreation: event.cacheCreationTokens,
      costUsd: event.costUsd.toString(),
      costUsdMicros: event.costUsdMicros ?? null,
      durationMs: event.durationMs,
      requestId: event.requestId ?? null,
      clientRequestId: event.clientRequestId ?? null,
      ...eventCorrelationColumns(event),
    };
    return client.claudeCodeApiRequest.upsert({
      where: {
        sessionId_startedAt_model: {
          sessionId: event.sessionId,
          startedAt: event.startedAt,
          model: event.model,
        },
      },
      create: {
        id: deterministicEventId(
          event.sessionId,
          ClaudeCodeOtelTableName.ApiRequest,
          event.startedAt,
          event.model
        ),
        sessionId: event.sessionId,
        model: event.model,
        startedAt: event.startedAt,
        ...detail,
        dataRevision: effectiveDataRevision(),
        createdAt: now,
        updatedAt: now,
      },
      update: {
        ...detail,
        dataRevision: effectiveDataRevision(),
        updatedAt: now,
      },
    });
  }

  return client.tokenUsage.upsert({
    where: {
      sessionId_model: {
        sessionId: event.sessionId,
        model: event.model,
      },
    },
    create: {
      sessionId: event.sessionId,
      model: event.model,
      inputTokens: event.inputTokens,
      outputTokens: event.outputTokens,
      cacheReadTokens: event.cacheReadTokens,
      cacheWriteTokens: event.cacheCreationTokens,
      rawInput: event.inputTokens,
      rawOutput: event.outputTokens,
      rawCacheRead: event.cacheReadTokens,
      rawCacheWrite: event.cacheCreationTokens,
      createdAt: event.observedAt ?? now,
      updatedAt: now,
    },
    update: {
      inputTokens: event.inputTokens,
      outputTokens: event.outputTokens,
      cacheReadTokens: event.cacheReadTokens,
      cacheWriteTokens: event.cacheCreationTokens,
      rawInput: event.inputTokens,
      rawOutput: event.outputTokens,
      rawCacheRead: event.cacheReadTokens,
      rawCacheWrite: event.cacheCreationTokens,
      updatedAt: now,
    },
  });
}

function readWarningSignalType(
  event: unknown
): ClaudeCodeOtelWarningSignalType | null {
  const result = z.object({ type: z.string() }).safeParse(event);
  if (!result.success) {
    return null;
  }

  const signalType = claudeCodeOtelSignalTypeSchema.safeParse(result.data.type);
  if (signalType.success) {
    return signalType.data;
  }
  return ClaudeCodeOtelWarningSignalType.Unknown;
}

function summarizeIssues(error: z.ZodError): string[] {
  return error.issues.slice(0, 5).map((issue) => {
    const path = issue.path.join(".");
    if (path) {
      return `${path}: ${issue.message}`;
    }
    return issue.message;
  });
}

function createCostEventOperation(
  client: Prisma.TransactionClient,
  event: ClaudeCodeCostUsageSignal,
  now: string
) {
  const attributionKey = attributionKeyOf(event);
  const attribution = {
    attributionKey,
    attributionSource: attributionSourceOf(event),
    agentName: event.agentName ?? null,
    skillName: event.skillName ?? null,
    pluginName: event.pluginName ?? null,
    marketplaceName: event.marketplaceName ?? null,
    mcpServerName: event.mcpServerName ?? null,
    mcpToolName: event.mcpToolName ?? null,
    querySource: event.querySource ?? null,
    speed: event.speed ?? null,
    effort: event.effort ?? null,
  };
  return client.claudeCodeCostEvent.upsert({
    where: {
      sessionId_model_observedAt_attributionKey: {
        sessionId: event.sessionId,
        model: event.model,
        observedAt: event.observedAt,
        attributionKey,
      },
    },
    create: {
      id: deterministicEventId(
        event.sessionId,
        ClaudeCodeOtelTableName.CostEvent,
        event.observedAt,
        event.model,
        attributionKey
      ),
      sessionId: event.sessionId,
      model: event.model,
      observedAt: event.observedAt,
      costUsd: event.costUsd.toString(),
      ...attribution,
      dataRevision: effectiveDataRevision(),
      createdAt: now,
      updatedAt: now,
    },
    update: {
      costUsd: event.costUsd.toString(),
      ...attribution,
      dataRevision: effectiveDataRevision(),
      updatedAt: now,
    },
  });
}

function createErrorEventOperation(
  client: Prisma.TransactionClient,
  event: ClaudeCodeErrorEventSignal,
  now: string
) {
  const occurrenceKey = errorOccurrenceKeyOf(event);
  const taxonomy = {
    model: event.model ?? null,
    statusCode: event.statusCode ?? null,
    attempt: event.attempt ?? null,
    errorCategory: event.errorCategory ?? null,
    durationMs: event.durationMs ?? null,
    requestId: event.requestId ?? null,
    clientRequestId: event.clientRequestId ?? null,
    refusalCategory: event.refusalCategory ?? null,
    serverFallbackHop: event.serverFallbackHop ?? null,
    hasCategory: event.hasCategory ?? null,
    hasExplanation: event.hasExplanation ?? null,
    errorName: event.errorName ?? null,
    errorCode: event.errorCode ?? null,
    ...eventCorrelationColumns(event),
  };
  return client.claudeCodeErrorEvent.upsert({
    where: {
      sessionId_errorKind_observedAt_occurrenceKey: {
        sessionId: event.sessionId,
        errorKind: event.errorKind,
        observedAt: event.observedAt,
        occurrenceKey,
      },
    },
    create: {
      id: deterministicEventId(
        event.sessionId,
        ClaudeCodeOtelTableName.ErrorEvent,
        event.observedAt,
        event.errorKind,
        occurrenceKey
      ),
      sessionId: event.sessionId,
      errorKind: event.errorKind,
      observedAt: event.observedAt,
      occurrenceKey,
      ...taxonomy,
      dataRevision: effectiveDataRevision(),
      createdAt: now,
      updatedAt: now,
    },
    update: {
      ...taxonomy,
      dataRevision: effectiveDataRevision(),
      updatedAt: now,
    },
  });
}

function createPermissionModeChangeOperation(
  client: Prisma.TransactionClient,
  event: ClaudeCodePermissionModeChangeSignal,
  now: string
) {
  const detail = {
    trigger: event.trigger ?? null,
    ...eventCorrelationColumns(event),
  };
  return client.claudeCodePermissionModeChange.upsert({
    where: {
      sessionId_observedAt_fromMode_toMode: {
        sessionId: event.sessionId,
        observedAt: event.observedAt,
        fromMode: event.fromMode,
        toMode: event.toMode,
      },
    },
    create: {
      id: deterministicEventId(
        event.sessionId,
        ClaudeCodeOtelTableName.PermissionModeChange,
        event.observedAt,
        event.toMode,
        event.fromMode
      ),
      sessionId: event.sessionId,
      observedAt: event.observedAt,
      fromMode: event.fromMode,
      toMode: event.toMode,
      ...detail,
      dataRevision: effectiveDataRevision(),
      createdAt: now,
      updatedAt: now,
    },
    update: {
      ...detail,
      dataRevision: effectiveDataRevision(),
      updatedAt: now,
    },
  });
}
