import type { TranscriptTurnIdentity } from "./transcript-turn-identity.ts";

export const TRACE_TOOL_INPUT_MAX_CHARS = 2000 as const;
export const TRACE_TOOL_OUTPUT_MAX_CHARS = 8000 as const;

export const TOOL_CALL_DETAIL_STATES = [
  "available",
  "truncated",
  "redacted",
  "unavailable",
  "malformed",
] as const;

export type ToolCallDetailState = (typeof TOOL_CALL_DETAIL_STATES)[number];

export type ToolItem = {
  label: string;
  detail: string;
  err: boolean;
  id?: string;
  callId?: string;
  detailState?: ToolCallDetailState;
  input?: string;
  inputTruncated?: boolean;
  output?: string;
  outputTruncated?: boolean;
  durationMs?: number;
  status?: string;
  transcriptIdentity?: TranscriptTurnIdentity;
};

export type ToolCats = {
  bash?: number;
  read?: number;
  tool?: number;
};

export function resolveToolCallDetailState(
  tool: Pick<
    ToolItem,
    | "detailState"
    | "input"
    | "output"
    | "inputTruncated"
    | "outputTruncated"
    | "status"
    | "durationMs"
  >
): ToolCallDetailState {
  if (tool.detailState) {
    return tool.detailState;
  }
  const hasInlineDetail =
    Boolean(tool.input) ||
    Boolean(tool.output) ||
    Boolean(tool.status) ||
    tool.durationMs !== undefined;
  if (!hasInlineDetail) {
    return "unavailable";
  }
  return tool.inputTruncated || tool.outputTruncated
    ? "truncated"
    : "available";
}

export function toolCallDetailEmptyMessage(
  state: ToolCallDetailState
): string | null {
  switch (state) {
    case "redacted":
      return "Detail for this call was redacted.";
    case "unavailable":
      return "Detail for this call isn't loaded in this view.";
    case "malformed":
      return "Detail for this call couldn't be read.";
    case "available":
    case "truncated":
      return null;
    default: {
      const _exhaustive: never = state;
      return _exhaustive;
    }
  }
}
