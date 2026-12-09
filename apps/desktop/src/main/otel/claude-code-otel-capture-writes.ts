import { effectiveDataRevision } from "../collectors/engine/effective-data-revision.js";
import { deterministicEventId } from "../database/deterministic-event-id.js";
import type { Prisma } from "../database/generated/client.js";
import { eventCorrelationColumns } from "./claude-code-otel-event-correlation.js";
import {
  authOccurrenceKeyOf,
  type ClaudeCodeActiveTimeSignal,
  type ClaudeCodeAuthEventSignal,
  type ClaudeCodeLinesOfCodeSignal,
  type ClaudeCodeLlmRequestSignal,
  type ClaudeCodeMcpServerConnectionSignal,
  ClaudeCodeOtelTableName,
  type ClaudeCodePluginEventSignal,
  type ClaudeCodeSessionIdentitySignal,
  type ClaudeCodeSessionStartSignal,
  type ClaudeCodeToolResultSignal,
  mcpConnectionKeyOf,
  pluginKeyOf,
  toolResultKeyOf,
} from "./claude-code-otel-signal-contract.js";

type ClaudeCodeOtelWriteClient = Prisma.TransactionClient;

export function createMcpServerConnectionOperation(
  client: ClaudeCodeOtelWriteClient,
  event: ClaudeCodeMcpServerConnectionSignal,
  now: string
) {
  const connectionKey = mcpConnectionKeyOf(event);
  const detail = {
    transportType: event.transportType ?? null,
    serverScope: event.serverScope ?? null,
    durationMs: event.durationMs ?? null,
    errorCode: event.errorCode ?? null,
    isPlugin: event.isPlugin ?? null,
    pluginIdHash: event.pluginIdHash ?? null,
    ...eventCorrelationColumns(event),
  };
  return client.claudeCodeMcpServerConnection.upsert({
    where: {
      sessionId_observedAt_status_connectionKey: {
        sessionId: event.sessionId,
        observedAt: event.observedAt,
        status: event.status,
        connectionKey,
      },
    },
    create: {
      id: deterministicEventId(
        event.sessionId,
        ClaudeCodeOtelTableName.McpServerConnection,
        event.observedAt,
        event.status,
        connectionKey
      ),
      sessionId: event.sessionId,
      observedAt: event.observedAt,
      status: event.status,
      connectionKey,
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

export function createAuthEventOperation(
  client: ClaudeCodeOtelWriteClient,
  event: ClaudeCodeAuthEventSignal,
  now: string
) {
  const occurrenceKey = authOccurrenceKeyOf(event);
  const detail = {
    success: event.success ?? null,
    authMethod: event.authMethod ?? null,
    errorCategory: event.errorCategory ?? null,
    statusCode: event.statusCode ?? null,
    ...eventCorrelationColumns(event),
  };
  return client.claudeCodeAuthEvent.upsert({
    where: {
      sessionId_observedAt_action_occurrenceKey: {
        sessionId: event.sessionId,
        observedAt: event.observedAt,
        action: event.action,
        occurrenceKey,
      },
    },
    create: {
      id: deterministicEventId(
        event.sessionId,
        ClaudeCodeOtelTableName.AuthEvent,
        event.observedAt,
        event.action,
        occurrenceKey
      ),
      sessionId: event.sessionId,
      observedAt: event.observedAt,
      action: event.action,
      occurrenceKey,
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

export function createPluginEventOperation(
  client: ClaudeCodeOtelWriteClient,
  event: ClaudeCodePluginEventSignal,
  now: string
) {
  const pluginKey = pluginKeyOf(event);
  const detail = {
    pluginName: event.pluginName ?? null,
    pluginVersion: event.pluginVersion ?? null,
    marketplaceName: event.marketplaceName ?? null,
    marketplaceIsOfficial: event.marketplaceIsOfficial ?? null,
    installTrigger: event.installTrigger ?? null,
    ...eventCorrelationColumns(event),
  };
  return client.claudeCodePluginEvent.upsert({
    where: {
      sessionId_lifecycle_observedAt_pluginKey: {
        sessionId: event.sessionId,
        lifecycle: event.lifecycle,
        observedAt: event.observedAt,
        pluginKey,
      },
    },
    create: {
      id: deterministicEventId(
        event.sessionId,
        ClaudeCodeOtelTableName.PluginEvent,
        event.observedAt,
        event.lifecycle,
        pluginKey
      ),
      sessionId: event.sessionId,
      lifecycle: event.lifecycle,
      observedAt: event.observedAt,
      pluginKey,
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

export function createLinesOfCodeOperation(
  client: ClaudeCodeOtelWriteClient,
  event: ClaudeCodeLinesOfCodeSignal,
  now: string
) {
  return client.claudeCodeLinesOfCode.upsert({
    where: {
      sessionId_model_observedAt_changeType: {
        sessionId: event.sessionId,
        model: event.model,
        observedAt: event.observedAt,
        changeType: event.changeType,
      },
    },
    create: {
      id: deterministicEventId(
        event.sessionId,
        ClaudeCodeOtelTableName.LinesOfCode,
        event.observedAt,
        event.model,
        event.changeType
      ),
      sessionId: event.sessionId,
      model: event.model,
      observedAt: event.observedAt,
      changeType: event.changeType,
      lineCount: event.lineCount,
      dataRevision: effectiveDataRevision(),
      createdAt: now,
      updatedAt: now,
    },
    update: {
      lineCount: event.lineCount,
      dataRevision: effectiveDataRevision(),
      updatedAt: now,
    },
  });
}

export function createSessionStartOperation(
  client: ClaudeCodeOtelWriteClient,
  event: ClaudeCodeSessionStartSignal,
  now: string
) {
  return client.claudeCodeSessionStart.upsert({
    where: {
      sessionId_observedAt_startType: {
        sessionId: event.sessionId,
        observedAt: event.observedAt,
        startType: event.startType,
      },
    },
    create: {
      id: deterministicEventId(
        event.sessionId,
        ClaudeCodeOtelTableName.SessionStart,
        event.observedAt,
        event.startType
      ),
      sessionId: event.sessionId,
      observedAt: event.observedAt,
      startType: event.startType,
      sessionCount: event.sessionCount,
      dataRevision: effectiveDataRevision(),
      createdAt: now,
      updatedAt: now,
    },
    update: {
      sessionCount: event.sessionCount,
      dataRevision: effectiveDataRevision(),
      updatedAt: now,
    },
  });
}

export function createActiveTimeOperation(
  client: ClaudeCodeOtelWriteClient,
  event: ClaudeCodeActiveTimeSignal,
  now: string
) {
  return client.claudeCodeActiveTime.upsert({
    where: {
      sessionId_observedAt_activityType: {
        sessionId: event.sessionId,
        observedAt: event.observedAt,
        activityType: event.activityType,
      },
    },
    create: {
      id: deterministicEventId(
        event.sessionId,
        ClaudeCodeOtelTableName.ActiveTime,
        event.observedAt,
        event.activityType
      ),
      sessionId: event.sessionId,
      observedAt: event.observedAt,
      activityType: event.activityType,
      seconds: event.seconds.toString(),
      dataRevision: effectiveDataRevision(),
      createdAt: now,
      updatedAt: now,
    },
    update: {
      seconds: event.seconds.toString(),
      dataRevision: effectiveDataRevision(),
      updatedAt: now,
    },
  });
}

export function createToolResultOperation(
  client: ClaudeCodeOtelWriteClient,
  event: ClaudeCodeToolResultSignal,
  now: string
) {
  const resultKey = toolResultKeyOf(event);
  const detail = {
    toolUseId: event.toolUseId ?? null,
    success: event.success ?? null,
    errorType: event.errorType ?? null,
    toolInputSizeBytes: event.toolInputSizeBytes ?? null,
    toolResultSizeBytes: event.toolResultSizeBytes ?? null,
    mcpServerScope: event.mcpServerScope ?? null,
    ...eventCorrelationColumns(event),
  };
  return client.claudeCodeToolResult.upsert({
    where: {
      sessionId_toolName_observedAt_resultKey: {
        sessionId: event.sessionId,
        toolName: event.toolName,
        observedAt: event.observedAt,
        resultKey,
      },
    },
    create: {
      id: deterministicEventId(
        event.sessionId,
        ClaudeCodeOtelTableName.ToolResult,
        event.observedAt,
        event.toolName,
        resultKey
      ),
      sessionId: event.sessionId,
      toolName: event.toolName,
      observedAt: event.observedAt,
      resultKey,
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

export function createSessionIdentityOperation(
  client: ClaudeCodeOtelWriteClient,
  event: ClaudeCodeSessionIdentitySignal,
  now: string
) {
  return client.$executeRawUnsafe(
    SESSION_IDENTITY_UPSERT_SQL,
    event.sessionId,
    event.observedAt,
    event.organizationId ?? null,
    event.userAccountUuid ?? null,
    event.userAccountId ?? null,
    event.identitySource ?? null,
    event.terminalType ?? null,
    event.appVersion ?? null,
    event.appEntrypoint ?? null,
    effectiveDataRevision(),
    now
  );
}

const LLM_REQUEST_COLUMNS = {
  sessionId: "session_id",
  parentSpanId: "parent_span_id",
  startedAt: "started_at",
  model: "model",
  querySource: "query_source",
  speed: "speed",
  requestContext: "request_context",
  durationMs: "duration_ms",
  ttftMs: "ttft_ms",
  stopReason: "stop_reason",
  finishReasons: "finish_reasons",
  responseHasToolCall: "response_has_tool_call",
  attempt: "attempt",
  success: "success",
  statusCode: "status_code",
  requestId: "request_id",
  clientRequestId: "client_request_id",
  responseId: "response_id",
  agentId: "agent_id",
  parentAgentId: "parent_agent_id",
  workflowRunId: "workflow_run_id",
  workflowName: "workflow_name",
  inputTokens: "input_tokens",
  outputTokens: "output_tokens",
  cacheReadTokens: "cache_read_tokens",
  cacheCreationTokens: "cache_creation_tokens",
} as const;

type LlmRequestField = keyof typeof LLM_REQUEST_COLUMNS;

type LlmRequestRow = Record<LlmRequestField, string | number | null>;

const LLM_REQUEST_FIELDS = Object.keys(
  LLM_REQUEST_COLUMNS
) as LlmRequestField[];

const LLM_REQUEST_IDENTICAL_PREDICATE = LLM_REQUEST_FIELDS.map(
  (field) =>
    `"${ClaudeCodeOtelTableName.LlmRequest}"."${LLM_REQUEST_COLUMNS[field]}" IS EXCLUDED."${LLM_REQUEST_COLUMNS[field]}"`
).join(" AND ");

const LLM_REQUEST_INSERT_SQL = `
  INSERT INTO "${ClaudeCodeOtelTableName.LlmRequest}" (
    "id", "trace_id", "span_id",
    ${LLM_REQUEST_FIELDS.map((field) => `"${LLM_REQUEST_COLUMNS[field]}"`).join(", ")},
    "data_revision", "created_at", "updated_at"
  )
  VALUES (
    $1, $2, $3,
    ${LLM_REQUEST_FIELDS.map((_, index) => `$${index + 4}`).join(", ")},
    $${LLM_REQUEST_FIELDS.length + 4}, $${LLM_REQUEST_FIELDS.length + 5}, $${LLM_REQUEST_FIELDS.length + 5}
  )
  ON CONFLICT ("trace_id", "span_id") DO UPDATE SET
    "data_revision" = EXCLUDED."data_revision",
    "updated_at" = EXCLUDED."updated_at"
  WHERE ${LLM_REQUEST_IDENTICAL_PREDICATE}
`;

function sqliteBoolean(value: boolean | undefined): number | null {
  if (value === undefined) {
    return null;
  }
  return value ? 1 : 0;
}

export function createLlmRequestOperation(
  client: ClaudeCodeOtelWriteClient,
  event: ClaudeCodeLlmRequestSignal,
  now: string
): Promise<number> {
  const detail: LlmRequestRow = {
    sessionId: event.sessionId,
    parentSpanId: event.parentSpanId ?? null,
    startedAt: event.startedAt,
    model: event.model ?? null,
    querySource: event.querySource ?? null,
    speed: event.speed ?? null,
    requestContext: event.requestContext ?? null,
    durationMs: event.durationMs ?? null,
    ttftMs: event.ttftMs ?? null,
    stopReason: event.stopReason ?? null,
    finishReasons: event.finishReasons ?? null,
    responseHasToolCall: sqliteBoolean(event.responseHasToolCall),
    attempt: event.attempt ?? null,
    success: sqliteBoolean(event.success),
    statusCode: event.statusCode ?? null,
    requestId: event.requestId ?? null,
    clientRequestId: event.clientRequestId ?? null,
    responseId: event.responseId ?? null,
    agentId: event.agentId ?? null,
    parentAgentId: event.parentAgentId ?? null,
    workflowRunId: event.workflowRunId ?? null,
    workflowName: event.workflowName ?? null,
    inputTokens: event.inputTokens,
    outputTokens: event.outputTokens,
    cacheReadTokens: event.cacheReadTokens,
    cacheCreationTokens: event.cacheCreationTokens,
  };
  return client.$executeRawUnsafe(
    LLM_REQUEST_INSERT_SQL,
    deterministicEventId(
      event.sessionId,
      ClaudeCodeOtelTableName.LlmRequest,
      event.startedAt,
      event.traceId,
      event.spanId
    ),
    event.traceId,
    event.spanId,
    ...LLM_REQUEST_FIELDS.map((field) => detail[field]),
    effectiveDataRevision(),
    now
  );
}

const SESSION_IDENTITY_UPSERT_SQL = `INSERT INTO ${ClaudeCodeOtelTableName.SessionIdentity} (
     session_id, observed_at, organization_id, user_account_uuid,
     user_account_id, identity_source, terminal_type, app_version,
     app_entrypoint, data_revision, created_at, updated_at
   ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $11)
   ON CONFLICT(session_id) DO UPDATE SET
     organization_id = COALESCE(${ClaudeCodeOtelTableName.SessionIdentity}.organization_id, excluded.organization_id),
     user_account_uuid = COALESCE(${ClaudeCodeOtelTableName.SessionIdentity}.user_account_uuid, excluded.user_account_uuid),
     user_account_id = COALESCE(${ClaudeCodeOtelTableName.SessionIdentity}.user_account_id, excluded.user_account_id),
     identity_source = COALESCE(${ClaudeCodeOtelTableName.SessionIdentity}.identity_source, excluded.identity_source),
     terminal_type = COALESCE(${ClaudeCodeOtelTableName.SessionIdentity}.terminal_type, excluded.terminal_type),
     app_version = COALESCE(${ClaudeCodeOtelTableName.SessionIdentity}.app_version, excluded.app_version),
     app_entrypoint = COALESCE(${ClaudeCodeOtelTableName.SessionIdentity}.app_entrypoint, excluded.app_entrypoint),
     data_revision = excluded.data_revision,
     updated_at = excluded.updated_at`;
