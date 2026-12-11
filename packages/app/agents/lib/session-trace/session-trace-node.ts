import type {
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationReadRow,
  AgentComponentInvocationUsageMeasurement,
} from "@repo/api/src/types/agent-component-invocation";
import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";

export const SessionTraceExtentSource = {
  Measured: "measured",
  Inferred: "inferred",
  Unresolved: "unresolved",
} as const;
export type SessionTraceExtentSource =
  (typeof SessionTraceExtentSource)[keyof typeof SessionTraceExtentSource];

export type SessionTraceTelemetry = {
  durationMs?: number;
  succeeded?: boolean;
  model?: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  estimatedCost?: number;
  footprintTokens?: number;
  usageMeasurement?: AgentComponentInvocationUsageMeasurement;
};

export type SessionTraceInvocation = {
  externalInvocationId: string;
  parentExternalInvocationId?: string;
  externalAgentId?: string;
  kind: AgentComponentInvocationKind;
  componentKey: string;
  sequence: number;
  invokedAt: string | null;
  attributionStatus: AgentComponentInvocationAttributionStatus;
  evidenceClass: AgentComponentInvocationEvidenceClass;
  definitionHash?: string;
  definitionVersionId?: string;
  packId?: string;
  repositoryFullName?: string;
  repositoryCommit?: string;
  branchName?: string;
} & SessionTraceTelemetry;

export type SessionTraceSpan = {
  invocation: SessionTraceInvocation;
  depth: number;
  ancestry: readonly string[];
  startMs: number;
  endMs: number;
  extentSource: SessionTraceExtentSource;
  selfMs: number;
  subtreeMs: number;
  subtreeCostUsd: number;
  subtreeFootprintTokens: number;
  subtreeInputTokens: number;
  subtreeOutputTokens: number;
  subtreeErrorCount: number;
  onCriticalPath: boolean;
  children: readonly SessionTraceSpan[];
};

export type SessionTrace = {
  roots: readonly SessionTraceSpan[];
  unplaced: readonly SessionTraceInvocation[];
  originMs: number;
  totalMs: number;
  maxDepth: number;
  spanCount: number;
  agentCount: number;
  measuredSpanCount: number;
  inferredSpanCount: number;
  errorCount: number;
  totalFootprintTokens: number;
  totalInputTokens: number;
  totalOutputTokens: number;
  totalCacheReadTokens: number;
  succeededReportedCount: number;
  durationReportedCount: number;
  costReportedCount: number;
  footprintReportedCount: number;
  turnTokenReportedCount: number;
};

export const SESSION_TRACE_KIND_ORDER: readonly AgentComponentInvocationKind[] =
  [
    AgentComponentInvocationKind.Command,
    AgentComponentInvocationKind.Skill,
    AgentComponentInvocationKind.Subagent,
    AgentComponentInvocationKind.Orchestration,
    AgentComponentInvocationKind.Tool,
    AgentComponentInvocationKind.Mcp,
    AgentComponentInvocationKind.Hook,
  ];

export const SESSION_TRACE_KIND_TOKEN: Readonly<
  Record<AgentComponentInvocationKind, string>
> = {
  [AgentComponentInvocationKind.Command]: "var(--chart-8)",
  [AgentComponentInvocationKind.Skill]: "var(--chart-2)",
  [AgentComponentInvocationKind.Subagent]: "var(--info)",
  [AgentComponentInvocationKind.Orchestration]: "var(--chart-9)",
  [AgentComponentInvocationKind.Tool]: "var(--chart-3)",
  [AgentComponentInvocationKind.Mcp]: "var(--chart-5)",
  [AgentComponentInvocationKind.Hook]: "var(--warning)",
};

export const SESSION_TRACE_KIND_LABEL: Readonly<
  Record<AgentComponentInvocationKind, string>
> = {
  [AgentComponentInvocationKind.Tool]: "Tool",
  [AgentComponentInvocationKind.Mcp]: "MCP",
  [AgentComponentInvocationKind.Orchestration]: "Orchestration",
  [AgentComponentInvocationKind.Command]: "Command",
  [AgentComponentInvocationKind.Skill]: "Skill",
  [AgentComponentInvocationKind.Subagent]: "Subagent",
  [AgentComponentInvocationKind.Hook]: "Hook",
};

export const SESSION_TRACE_EXTENT_LABEL: Readonly<
  Record<SessionTraceExtentSource, string>
> = {
  [SessionTraceExtentSource.Measured]: "Measured",
  [SessionTraceExtentSource.Inferred]: "Inferred",
  [SessionTraceExtentSource.Unresolved]: "Not placed",
};

export const SESSION_TRACE_EXTENT_NOTE: Readonly<
  Record<SessionTraceExtentSource, string>
> = {
  [SessionTraceExtentSource.Measured]:
    "An elapsed span bracketed this call, so the bar width is its latency.",
  [SessionTraceExtentSource.Inferred]:
    "Only a start instant was recorded. The bar runs to the next sibling or the parent's close, so its width is an upper bound on latency — not latency.",
  [SessionTraceExtentSource.Unresolved]:
    "This call carries no timestamp, so it cannot be placed on the axis. It is listed by its position in the session instead.",
};

export function sessionTraceKindSwatchStyle(
  kind: AgentComponentInvocationKind
) {
  const token = SESSION_TRACE_KIND_TOKEN[kind];
  return {
    backgroundColor: token,
    boxShadow: `inset 0 0 0 1px color-mix(in oklab, ${token} 62%, var(--foreground))`,
  };
}

export function sessionTraceHatchFill(fill: string) {
  return `repeating-linear-gradient(135deg, ${fill} 0 3px, color-mix(in oklab, ${fill} 18%, transparent) 3px 6px)`;
}

export function toSessionTraceInvocation(
  row: AgentComponentInvocationReadRow & Partial<SessionTraceTelemetry>
): SessionTraceInvocation {
  return {
    externalInvocationId: row.externalInvocationId,
    ...(row.parentExternalInvocationId === undefined
      ? {}
      : { parentExternalInvocationId: row.parentExternalInvocationId }),
    ...(row.externalAgentId === undefined
      ? {}
      : { externalAgentId: row.externalAgentId }),
    kind: row.kind,
    componentKey: row.componentKey,
    sequence: row.sequence,
    invokedAt: row.invokedAt,
    attributionStatus: row.status,
    evidenceClass: row.evidenceClass,
    ...(row.definitionHash === undefined
      ? {}
      : { definitionHash: row.definitionHash }),
    ...(row.definitionVersionId === undefined
      ? {}
      : { definitionVersionId: row.definitionVersionId }),
    ...(row.packId === undefined ? {} : { packId: row.packId }),
    ...(row.repositoryFullName === undefined
      ? {}
      : { repositoryFullName: row.repositoryFullName }),
    ...(row.repositoryCommit === undefined
      ? {}
      : { repositoryCommit: row.repositoryCommit }),
    ...(row.branchName === undefined ? {} : { branchName: row.branchName }),
    ...(row.durationMs === undefined ? {} : { durationMs: row.durationMs }),
    ...(row.succeeded === undefined ? {} : { succeeded: row.succeeded }),
    ...(row.model === undefined ? {} : { model: row.model }),
    ...(row.inputTokens === undefined ? {} : { inputTokens: row.inputTokens }),
    ...(row.outputTokens === undefined
      ? {}
      : { outputTokens: row.outputTokens }),
    ...(row.cacheReadTokens === undefined
      ? {}
      : { cacheReadTokens: row.cacheReadTokens }),
    ...(row.cacheWriteTokens === undefined
      ? {}
      : { cacheWriteTokens: row.cacheWriteTokens }),
    ...(row.estimatedCost === undefined
      ? {}
      : { estimatedCost: row.estimatedCost }),
    ...(row.footprintTokens === undefined
      ? {}
      : { footprintTokens: row.footprintTokens }),
    ...(row.usageMeasurement === undefined
      ? {}
      : { usageMeasurement: row.usageMeasurement }),
  };
}
