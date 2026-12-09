import type {
  SessionTimelineEvent,
  SyncedAgentSessionEvent,
} from "@repo/api/src/types/agent-session";
import {
  type ToolCallDetailState,
  TRACE_TOOL_INPUT_MAX_CHARS,
  TRACE_TOOL_OUTPUT_MAX_CHARS,
} from "@repo/api/src/types/agent-session-tool-call";
import {
  asRecord,
  clipText,
  commandDetail,
  jsonToDisplayText,
  numberValue,
  statusDetail,
  timestampMs,
} from "./agent-session-projection-utils";

const REDACTION_MARKER_KEYS = [
  "redacted",
  "isRedacted",
  "is_redacted",
] as const;

function isRedactedData(data: Record<string, unknown>): boolean {
  return REDACTION_MARKER_KEYS.some((key) => Boolean(data[key]));
}

export function eventIndicatesToolError(
  event: SyncedAgentSessionEvent
): boolean {
  if (event.eventType.toLowerCase().includes("error")) {
    return true;
  }
  const data = asRecord(event.data);
  if (!data) {
    return false;
  }
  if (data.isError === true || data.is_error === true) {
    return true;
  }
  const toolResponse = asRecord(data.tool_response);
  return toolResponse?.is_error === true || toolResponse?.isError === true;
}

export function toolCallDetailFields(
  event: SyncedAgentSessionEvent
): Partial<
  Pick<
    SessionTimelineEvent,
    | "toolInput"
    | "toolInputTruncated"
    | "toolOutput"
    | "toolOutputTruncated"
    | "toolDurationMs"
    | "toolStatus"
    | "toolDetailState"
  >
> {
  const data = asRecord(event.data);
  const fields: ReturnType<typeof toolCallDetailFields> = {};
  if (!data) {
    fields.toolDetailState = "unavailable";
    return fields;
  }
  if (isRedactedData(data)) {
    fields.toolDetailState = "redacted";
    return fields;
  }
  const toolInput = asRecord(data.tool_input);
  const toolResponse = asRecord(data.tool_response);

  let truncated = false;
  const rawInput = jsonToDisplayText(
    data.tool_input ?? commandDetail(data, toolInput)
  );
  if (rawInput) {
    const clipped = clipText(rawInput, TRACE_TOOL_INPUT_MAX_CHARS);
    fields.toolInput = clipped.text;
    if (clipped.truncated) {
      fields.toolInputTruncated = true;
      truncated = true;
    }
  }

  const rawOutput = jsonToDisplayText(data.tool_response);
  if (rawOutput) {
    const clipped = clipText(rawOutput, TRACE_TOOL_OUTPUT_MAX_CHARS);
    fields.toolOutput = clipped.text;
    if (clipped.truncated) {
      fields.toolOutputTruncated = true;
      truncated = true;
    }
  }

  const status = statusDetail(data, toolResponse);
  if (status) {
    fields.toolStatus = status;
  }

  const durationMs = toolCallDurationMs(data, toolResponse);
  if (durationMs !== undefined) {
    fields.toolDurationMs = durationMs;
  }

  fields.toolDetailState = deriveToolDetailState({
    hasInput: Boolean(rawInput),
    hasOutput: Boolean(rawOutput),
    hasMeta:
      fields.toolStatus !== undefined || fields.toolDurationMs !== undefined,
    truncated,
  });

  return fields;
}

function deriveToolDetailState(input: {
  hasInput: boolean;
  hasOutput: boolean;
  hasMeta: boolean;
  truncated: boolean;
}): ToolCallDetailState {
  if (!(input.hasInput || input.hasOutput || input.hasMeta)) {
    return "malformed";
  }
  return input.truncated ? "truncated" : "available";
}

function toolCallDurationMs(
  data: Record<string, unknown>,
  toolResponse: Record<string, unknown> | null
): number | undefined {
  const explicit = numberValue(
    data.durationMs ?? data.duration_ms ?? toolResponse?.durationMs
  );
  if (explicit > 0) {
    return explicit;
  }
  const startMs = timestampMs(data.startedAt ?? data.tMs ?? data.timestamp);
  const endMs = timestampMs(
    data.endedAt ?? data.resultTimestamp ?? toolResponse?.timestamp
  );
  if (startMs !== undefined && endMs !== undefined && endMs >= startMs) {
    return endMs - startMs;
  }
  return undefined;
}
