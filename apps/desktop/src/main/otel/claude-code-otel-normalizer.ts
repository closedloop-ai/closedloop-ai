import { canStoreAuthoritativeCostUsd } from "@repo/api/src/constants";
import {
  asOtlpRecordArray,
  decodeOtlpAttributes,
  groupOtlpLogRecordsByResource,
  groupOtlpMetricsByResource,
  groupOtlpSpansByResource,
  numberFromOtlpValue,
  type OtlpResourceGroup,
} from "@repo/shared-platform/otlp/decode-utilities";
import { OtlpExportKind } from "@repo/shared-platform/otlp/proto-descriptor";
import {
  identifiesClaude,
  otlpIdentityValues,
} from "../otlp/harness-identity.js";
import type { NormalizedOtlpExport } from "../telemetry/otlp-http-receiver.js";
import { asRecord } from "../util/api-response-utils.js";
import {
  ClaudeCodeOtelAttributeKey,
  eventTimeMsFrom,
  isoFromEpochMs,
  isoFromUnixNano,
  nonNegativeMeasurement,
  readString,
  trimmedString,
  withoutUndefinedValues,
} from "./claude-code-otel-attributes.js";
import {
  ClaudeCodeAttributionAttributeKey,
  type ClaudeCodeComponentAttribution,
} from "./claude-code-otel-attribution.js";
import {
  activeTimeSignalFrom,
  linesOfCodeSignalFrom,
  sessionStartSignalFrom,
} from "./claude-code-otel-counter-signals.js";
import { sessionIdentitySignalFrom } from "./claude-code-otel-identity.js";
import {
  isRecognizedEventName,
  logSignalFor,
} from "./claude-code-otel-log-signals.js";
import {
  type ClaudeCodeOtelSideTableSignal,
  ClaudeCodeOtelSignalType,
} from "./claude-code-otel-signal-contract.js";
import {
  aggregateCounterSignals,
  mergeSessionIdentitySignals,
  refuseLogSignalCollisions,
} from "./claude-code-otel-signal-reduction.js";
import {
  isRecognizedSpanName,
  spanSignalFor,
} from "./claude-code-otel-trace-signals.js";

export const ClaudeCodeOtelMetricName = {
  CostUsage: "claude_code.cost.usage",
  LinesOfCode: "claude_code.lines_of_code.count",
  SessionCount: "claude_code.session.count",
  ActiveTime: "claude_code.active_time.total",
} as const;
export type ClaudeCodeOtelMetricName =
  (typeof ClaudeCodeOtelMetricName)[keyof typeof ClaudeCodeOtelMetricName];

export const OtlpAggregationTemporality = {
  Unspecified: 0,
  Delta: 1,
  Cumulative: 2,
} as const;
export type OtlpAggregationTemporality =
  (typeof OtlpAggregationTemporality)[keyof typeof OtlpAggregationTemporality];

export type NormalizedClaudeCodeOtelSignal = ClaudeCodeOtelSideTableSignal;

export type ClaudeCodeOtelNormalizationResult = {
  signals: NormalizedClaudeCodeOtelSignal[];
  unusable: number;
  keyCollisions: number;
};

const CLAUDE_CODE_EVENT_NAME_PREFIX = "claude_code.";

export function normalizeClaudeCodeOtelExport(
  payload: NormalizedOtlpExport
): ClaudeCodeOtelNormalizationResult {
  if (payload.kind === OtlpExportKind.Metrics) {
    return normalizeMetricExport(payload.decodedPayload);
  }
  if (payload.kind === OtlpExportKind.Logs) {
    return normalizeLogExport(payload.decodedPayload);
  }
  return normalizeTraceExport(payload.decodedPayload);
}

const METRIC_POINT_BUILDERS = new Map<
  string,
  (
    attributes: Record<string, unknown>,
    dataPoint: Record<string, unknown>
  ) => NormalizedClaudeCodeOtelSignal | null
>([
  [ClaudeCodeOtelMetricName.CostUsage, costUsageSignalFrom],
  [ClaudeCodeOtelMetricName.LinesOfCode, linesOfCodeSignalFrom],
  [ClaudeCodeOtelMetricName.SessionCount, sessionStartSignalFrom],
  [ClaudeCodeOtelMetricName.ActiveTime, activeTimeSignalFrom],
]);

function normalizeMetricExport(
  decodedPayload: Record<string, unknown>
): ClaudeCodeOtelNormalizationResult {
  const signals: NormalizedClaudeCodeOtelSignal[] = [];
  let unusable = 0;

  for (const metric of claudeLeavesOf(
    groupOtlpMetricsByResource(
      asOtlpRecordArray(decodedPayload.resourceMetrics)
    )
  )) {
    const build =
      typeof metric.name === "string"
        ? METRIC_POINT_BUILDERS.get(metric.name)
        : undefined;
    if (build === undefined) {
      continue;
    }
    const sum = asRecord(metric.sum);
    const dataPoints = asOtlpRecordArray(sum.dataPoints);
    if (
      numberFromOtlpValue(sum.aggregationTemporality) !==
      OtlpAggregationTemporality.Delta
    ) {
      unusable += dataPoints.length;
      continue;
    }
    for (const dataPoint of dataPoints) {
      const attributes = decodeOtlpAttributes(
        asOtlpRecordArray(dataPoint.attributes)
      );
      pushSessionIdentity(
        signals,
        attributes,
        isoFromUnixNano(dataPoint.timeUnixNano)
      );
      const signal = build(attributes, dataPoint);
      if (signal) {
        signals.push(signal);
      } else {
        unusable += 1;
      }
    }
  }

  return {
    signals: mergeSessionIdentitySignals(aggregateCounterSignals(signals)),
    unusable,
    keyCollisions: 0,
  };
}

function normalizeLogExport(
  decodedPayload: Record<string, unknown>
): ClaudeCodeOtelNormalizationResult {
  const signals: NormalizedClaudeCodeOtelSignal[] = [];
  let unusable = 0;

  for (const record of claudeLeavesOf(
    groupOtlpLogRecordsByResource(
      asOtlpRecordArray(decodedPayload.resourceLogs)
    )
  )) {
    const attributes = decodeOtlpAttributes(
      asOtlpRecordArray(record.attributes)
    );
    const eventName = readEventName(attributes, record);
    const recognized = isRecognizedEventName(eventName);
    const signal = logSignalFor(eventName, attributes, record);
    if (recognized || signal) {
      pushSessionIdentity(
        signals,
        attributes,
        isoFromEpochMs(eventTimeMsFrom(attributes, record))
      );
    }
    if (signal) {
      signals.push(signal);
      continue;
    }
    if (recognized) {
      unusable += 1;
    }
  }

  const deduped = refuseLogSignalCollisions(signals);
  return {
    signals: mergeSessionIdentitySignals(deduped.signals),
    unusable: unusable + deduped.refused,
    keyCollisions: deduped.refused,
  };
}

function readEventName(
  attributes: Record<string, unknown>,
  record: Record<string, unknown>
): string | undefined {
  const stamped =
    readString(attributes, ClaudeCodeOtelAttributeKey.EventName) ??
    trimmedString(record.eventName);
  if (stamped === undefined) {
    return undefined;
  }
  return stamped.startsWith(CLAUDE_CODE_EVENT_NAME_PREFIX)
    ? stamped.slice(CLAUDE_CODE_EVENT_NAME_PREFIX.length)
    : stamped;
}

function costUsageSignalFrom(
  attributes: Record<string, unknown>,
  dataPoint: Record<string, unknown>
): NormalizedClaudeCodeOtelSignal | null {
  const sessionId = readString(
    attributes,
    ClaudeCodeOtelAttributeKey.SessionId
  );
  const model = readString(attributes, ClaudeCodeOtelAttributeKey.Model);
  const observedAt = isoFromUnixNano(dataPoint.timeUnixNano);
  const costUsd = storableCostUsd(
    nonNegativeMeasurement(
      numberFromOtlpValue(dataPoint.asDouble) ??
        numberFromOtlpValue(dataPoint.asInt)
    )
  );
  if (!(sessionId && model && observedAt) || costUsd === undefined) {
    return null;
  }
  return {
    type: ClaudeCodeOtelSignalType.CostUsage,
    sessionId,
    model,
    observedAt,
    costUsd,
    ...componentAttributionFrom(attributes),
  };
}

function componentAttributionFrom(
  attributes: Record<string, unknown>
): ClaudeCodeComponentAttribution {
  return withoutUndefinedValues({
    agentName: readString(
      attributes,
      ClaudeCodeAttributionAttributeKey.AgentName
    ),
    skillName: readString(
      attributes,
      ClaudeCodeAttributionAttributeKey.SkillName
    ),
    pluginName: readString(
      attributes,
      ClaudeCodeAttributionAttributeKey.PluginName
    ),
    marketplaceName: readString(
      attributes,
      ClaudeCodeAttributionAttributeKey.MarketplaceName
    ),
    mcpServerName: readString(
      attributes,
      ClaudeCodeAttributionAttributeKey.McpServerName
    ),
    mcpToolName: readString(
      attributes,
      ClaudeCodeAttributionAttributeKey.McpToolName
    ),
    querySource: readString(
      attributes,
      ClaudeCodeAttributionAttributeKey.QuerySource
    ),
    speed: readString(attributes, ClaudeCodeAttributionAttributeKey.Speed),
    effort: readString(attributes, ClaudeCodeAttributionAttributeKey.Effort),
  });
}

function claudeLeavesOf(
  groups: OtlpResourceGroup[]
): Record<string, unknown>[] {
  return groups
    .filter((group) =>
      identifiesClaude(
        otlpIdentityValues({
          names: leafNamesOf(group.leaves),
          resourceAttributes: [group.resourceAttributes],
        })
      )
    )
    .flatMap((group) => group.leaves);
}

function leafNamesOf(leaves: Record<string, unknown>[]): string[] {
  const names: string[] = [];
  for (const leaf of leaves) {
    if (typeof leaf.name === "string") {
      names.push(leaf.name);
    }
  }
  return names;
}

function storableCostUsd(value: number | undefined): number | undefined {
  if (value === undefined || !canStoreAuthoritativeCostUsd(value)) {
    return undefined;
  }
  return value;
}

function pushSessionIdentity(
  signals: NormalizedClaudeCodeOtelSignal[],
  attributes: Record<string, unknown>,
  observedAt: string | undefined
): void {
  if (!observedAt) {
    return;
  }
  const identity = sessionIdentitySignalFrom(attributes, observedAt);
  if (identity) {
    signals.push(identity);
  }
}

function normalizeTraceExport(
  decodedPayload: Record<string, unknown>
): ClaudeCodeOtelNormalizationResult {
  const signals: NormalizedClaudeCodeOtelSignal[] = [];
  let unusable = 0;
  for (const span of claudeLeavesOf(
    groupOtlpSpansByResource(asOtlpRecordArray(decodedPayload.resourceSpans))
  )) {
    if (!isRecognizedSpanName(span.name)) {
      continue;
    }
    const attributes = decodeOtlpAttributes(asOtlpRecordArray(span.attributes));
    const signal = spanSignalFor(span, attributes);
    if (signal) {
      signals.push(signal);
      continue;
    }
    unusable += 1;
  }
  const deduped = refuseLogSignalCollisions(signals);
  return {
    signals: deduped.signals,
    unusable: unusable + deduped.refused,
    keyCollisions: deduped.refused,
  };
}
