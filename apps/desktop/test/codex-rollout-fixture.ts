import { mkdirSync } from "node:fs";
import path from "node:path";
import { writeJsonl } from "./normalized-session-test-utils.js";

export const CODEX_UUID = "11111111-1111-4111-8111-111111111111";
export const CODEX_PARENT_UUID = "22222222-2222-4222-8222-222222222222";
export const CODEX_CHILD_UUID = "33333333-3333-4333-8333-333333333333";
export const CODEX_GRANDCHILD_UUID = "44444444-4444-4444-8444-444444444444";
export const CODEX_MISSING_PARENT_UUID = "55555555-5555-4555-8555-555555555555";
export const CODEX_DUPLICATE_UUID = "66666666-6666-4666-8666-666666666666";
export const CODEX_FORK_UUID = "77777777-7777-4777-8777-777777777777";

export const CODEX_FALLBACK_MODEL = "gpt-5-codex";

const DEFAULT_ROLLOUT_PREFIX = "2026-06-24T10-00-00";
const ROLLOUT_YEAR = "2026";
const ROLLOUT_MONTH = "06";
const ROLLOUT_DAY = "24";

export function writeCodexCollectorRollout(
  root: string,
  id: string,
  lines: unknown[],
  prefix = DEFAULT_ROLLOUT_PREFIX
): string {
  const dir = path.join(root, ROLLOUT_YEAR, ROLLOUT_MONTH, ROLLOUT_DAY);
  mkdirSync(dir, { recursive: true });
  return writeJsonl(dir, `rollout-${prefix}-${id}.jsonl`, lines);
}

export function codexRolloutPath(
  root: string,
  id: string,
  prefix = DEFAULT_ROLLOUT_PREFIX
): string {
  return path.join(
    root,
    ROLLOUT_YEAR,
    ROLLOUT_MONTH,
    ROLLOUT_DAY,
    `rollout-${prefix}-${id}.jsonl`
  );
}

export function codexSessionMeta(
  timestamp: string,
  payload: Record<string, unknown>
): unknown {
  return {
    timestamp,
    type: "session_meta",
    payload: {
      cwd: "/Users/dev/codex-parent",
      cli_version: "0.40.0",
      ...payload,
    },
  };
}

export function codexSubagentMeta(
  timestamp: string,
  id: string,
  parentThreadId: string,
  depth = 1
): unknown {
  return codexSessionMeta(timestamp, {
    id,
    source: {
      subagent: {
        agent_nickname: `child-${id.slice(0, 4)}`,
        agent_role: "worker",
        thread_spawn: {
          parent_thread_id: parentThreadId,
          depth,
        },
      },
    },
  });
}

export function codexTurn(
  timestamp: string,
  model = CODEX_FALLBACK_MODEL
): unknown {
  return {
    timestamp,
    type: "turn_context",
    payload: { model, cwd: "/Users/dev/codex-parent" },
  };
}

export function codexUser(timestamp: string): unknown {
  return {
    timestamp,
    type: "event_msg",
    payload: { type: "user_message", message: "work" },
  };
}

export function codexAssistant(timestamp: string): unknown {
  return {
    timestamp,
    type: "response_item",
    payload: {
      type: "message",
      role: "assistant",
      content: [{ type: "output_text", text: "done" }],
    },
  };
}

export type CodexTokenCountOptions = {
  model?: string | null;
  rateLimits?: unknown;
  lastTokenUsage?: {
    input_tokens: number;
    cached_input_tokens: number;
    output_tokens: number;
  };
};

export function codexTokenCount(
  timestamp: string,
  inputTokens: number,
  cachedInputTokens: number,
  outputTokens: number,
  options: CodexTokenCountOptions = {}
): unknown {
  const model =
    options.model === undefined ? CODEX_FALLBACK_MODEL : options.model;
  return {
    timestamp,
    type: "event_msg",
    payload: {
      type: "token_count",
      info: {
        total_token_usage: {
          input_tokens: inputTokens,
          cached_input_tokens: cachedInputTokens,
          output_tokens: outputTokens,
        },
        ...(options.lastTokenUsage
          ? { last_token_usage: options.lastTokenUsage }
          : {}),
        ...(options.rateLimits === undefined
          ? {}
          : { rate_limits: options.rateLimits }),
      },
      ...(model === null ? {} : { turn_context: { model } }),
    },
  };
}

export function codexMcpToolCallBegin(
  timestamp: string,
  argumentsValue: unknown
): unknown {
  return {
    timestamp,
    type: "event_msg",
    payload: {
      type: "mcp_tool_call_begin",
      server: "github",
      method: "create_pull_request",
      arguments: argumentsValue,
    },
  };
}

export function codexMcpToolCallEnd(
  timestamp: string,
  output: unknown,
  callId?: string
): unknown {
  return {
    timestamp,
    type: "event_msg",
    payload: {
      type: "mcp_tool_call_end",
      ...(callId === undefined ? {} : { call_id: callId }),
      output,
    },
  };
}

export function minimalCodexRollout(
  id: string,
  timestamp: string,
  totals: { input: number; cached: number; output: number },
  meta?: unknown
): unknown[] {
  return [
    meta ?? codexSessionMeta(timestamp, { id, source: "exec" }),
    codexTurn(timestamp),
    codexUser(timestamp),
    codexAssistant(timestamp),
    codexTokenCount(timestamp, totals.input, totals.cached, totals.output),
  ];
}
