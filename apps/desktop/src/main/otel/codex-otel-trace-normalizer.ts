import {
  asOtlpRecordArray,
  decodeOtlpAttributes,
  decodeOtlpBytesToHex,
  groupOtlpSpansByResource,
} from "@repo/shared-platform/otlp/decode-utilities";
import {
  identifiesCodex,
  otlpIdentityValues,
} from "../otlp/harness-identity.js";
import { isoFromUnixNano } from "./claude-code-otel-attributes.js";
import {
  CODEX_OTEL_MAX_BATCH_SPANS,
  type CodexOtelBatch,
  CodexOtelSpanStatus,
  parseCodexOtelBatch,
} from "./codex-otel-contract.js";

export type CodexOtelTraceNormalizationResult = {
  batch: CodexOtelBatch;
  unusable: number;
};

const SESSION_ID_ATTRIBUTE_KEYS = [
  "codex.session_id",
  "codex.conversation_id",
  "session.id",
  "session_id",
  "conversation.id",
  "conversation_id",
] as const;

const TOOL_NAME_ATTRIBUTE_KEYS = [
  "codex.tool_name",
  "tool.name",
  "tool_name",
] as const;

const OTLP_STATUS_CODE = {
  Unset: new Set<unknown>([0, "STATUS_CODE_UNSET"]),
  Ok: new Set<unknown>([1, "STATUS_CODE_OK"]),
  Error: new Set<unknown>([2, "STATUS_CODE_ERROR"]),
};

export function normalizeCodexOtelTraceExport(payload: {
  decodedPayload: Record<string, unknown>;
}): CodexOtelTraceNormalizationResult {
  const spans: unknown[] = [];
  let unusable = 0;
  for (const group of groupOtlpSpansByResource(
    asOtlpRecordArray(payload.decodedPayload.resourceSpans)
  )) {
    if (
      !identifiesCodex(
        otlpIdentityValues({ resourceAttributes: [group.resourceAttributes] })
      )
    ) {
      continue;
    }
    for (const span of group.leaves) {
      if (spans.length >= CODEX_OTEL_MAX_BATCH_SPANS) {
        unusable += 1;
        continue;
      }
      const row = codexSpanRowFrom(span, group.resourceAttributes);
      const validated = row === null ? null : validateSpan(row);
      if (validated) {
        spans.push(validated);
        continue;
      }
      unusable += 1;
    }
  }
  if (spans.length === 0) {
    return { batch: parseCodexOtelBatch({}), unusable };
  }
  return { batch: parseCodexOtelBatch({ spans }), unusable };
}

function validateSpan(span: unknown): unknown | null {
  try {
    const parsed = parseCodexOtelBatch({ spans: [span] });
    return parsed.spans[0] ?? null;
  } catch {
    return null;
  }
}

function firstStringAttribute(
  sources: Record<string, unknown>[],
  keys: readonly string[]
): string | undefined {
  for (const key of keys) {
    for (const source of sources) {
      const value = source[key];
      if (typeof value === "string" && value.trim().length > 0) {
        return value.trim();
      }
    }
  }
  return undefined;
}

function statusFrom(span: Record<string, unknown>): CodexOtelSpanStatus {
  const code = (span.status as Record<string, unknown> | undefined)?.code;
  if (OTLP_STATUS_CODE.Error.has(code)) {
    return CodexOtelSpanStatus.Error;
  }
  if (OTLP_STATUS_CODE.Ok.has(code)) {
    return CodexOtelSpanStatus.Ok;
  }
  return CodexOtelSpanStatus.Unset;
}

function codexSpanRowFrom(
  span: Record<string, unknown>,
  resourceAttributes: Record<string, unknown>
): Record<string, unknown> | null {
  const traceId = decodeOtlpBytesToHex(span.traceId, { bytes: "buffer" });
  const spanId = decodeOtlpBytesToHex(span.spanId, { bytes: "buffer" });
  const name = typeof span.name === "string" ? span.name.trim() : "";
  if (!(traceId && spanId && name)) {
    return null;
  }
  const attributes = decodeOtlpAttributes(asOtlpRecordArray(span.attributes));
  const sessionId = firstStringAttribute(
    [attributes, resourceAttributes],
    SESSION_ID_ATTRIBUTE_KEYS
  );
  if (!sessionId) {
    return null;
  }
  const startTime = isoFromUnixNano(span.startTimeUnixNano);
  const endTime = isoFromUnixNano(span.endTimeUnixNano);
  if (!(startTime && endTime)) {
    return null;
  }
  const durationMs = Date.parse(endTime) - Date.parse(startTime);
  if (!Number.isSafeInteger(durationMs) || durationMs < 0) {
    return null;
  }
  const parentSpanId = decodeOtlpBytesToHex(span.parentSpanId, {
    bytes: "buffer",
  });
  const toolName = firstStringAttribute([attributes], TOOL_NAME_ATTRIBUTE_KEYS);
  return {
    traceId,
    spanId,
    ...(parentSpanId ? { parentSpanId } : {}),
    sessionId,
    name,
    startTime,
    endTime,
    durationMs,
    status: statusFrom(span),
    ...(toolName ? { toolName } : {}),
    attributes,
    resourceAttributes,
  };
}
