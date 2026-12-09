import type { CodexProtocolSupport } from "../types";

export type { CodexProtocolSupport } from "../types";

export const CODEX_PROTOCOL_SUPPORT = {
  referenceRepo: "steipete/CodexBar",
  pinnedCommit: "963cda85aa2a4cfb85e52d771d22d9f3069951fa",
  reviewedOn: "2026-07-22",
  supportedRange: "codex rollout schema at pinnedCommit forward (open-ended)",
} as const satisfies CodexProtocolSupport;

export type CodexProtocolCategory =
  | "rollout_item"
  | "response_item"
  | "content"
  | "session_meta"
  | "turn_context"
  | "event_msg";

export const CODEX_PROTOCOL_CATEGORIES: readonly CodexProtocolCategory[] = [
  "rollout_item",
  "response_item",
  "content",
  "session_meta",
  "turn_context",
  "event_msg",
] as const;

export type CodexVariantDisposition = "decoded" | "ignored" | "opaque";

export type CodexInventoryEntry = {
  name: string;
  aliases?: readonly string[];
};

export type CodexProtocolInventory = Record<
  CodexProtocolCategory,
  readonly CodexInventoryEntry[]
>;

export type CodexCoverageEntry = {
  name: string;
  disposition: CodexVariantDisposition;
  rationale?: string;
  aliases?: readonly string[];
};

export type CodexParserCoverage = Record<
  CodexProtocolCategory,
  readonly CodexCoverageEntry[]
>;

export const CODEX_PROTOCOL_INVENTORY: CodexProtocolInventory = {
  rollout_item: [
    { name: "session_meta", aliases: ["session.created"] },
    { name: "turn_context", aliases: ["turn.context"] },
    { name: "event_msg", aliases: ["event"] },
    { name: "response_item", aliases: ["response.item"] },
  ],
  response_item: [
    { name: "message" },
    { name: "reasoning" },
    { name: "function_call" },
    { name: "function_call_output" },
    { name: "local_shell_call" },
    { name: "local_shell_call_output" },
    { name: "custom_tool_call" },
    { name: "custom_tool_call_output" },
    { name: "tool_search_call" },
  ],
  content: [{ name: "input_text" }, { name: "output_text" }, { name: "text" }],
  session_meta: [
    { name: "cwd", aliases: ["workdir"] },
    { name: "originator" },
    { name: "cli_version", aliases: ["version"] },
    { name: "git" },
    { name: "git_branch" },
    { name: "model" },
    { name: "session_id", aliases: ["id"] },
    { name: "instructions" },
  ],
  turn_context: [{ name: "model" }, { name: "cwd" }],
  event_msg: [
    { name: "item_completed" },
    { name: "user_message" },
    { name: "agent_message" },
    { name: "agent_message_delta" },
    { name: "agent_reasoning" },
    { name: "agent_reasoning_section_break" },
    { name: "token_count" },
    { name: "token_usage_record" },
    { name: "task_started" },
    { name: "compacted" },
    { name: "context_compacted" },
    { name: "error" },
    { name: "stream_error" },
    { name: "exec_command_begin" },
    { name: "patch_apply_begin" },
    { name: "mcp_tool_call_begin" },
    { name: "mcp_tool_call_end" },
    { name: "exec_command_end" },
    { name: "exec_command_output_delta" },
    { name: "patch_apply_end" },
    { name: "task_complete" },
  ],
};

const IGNORED_LIFECYCLE_RATIONALE =
  "Streamed lifecycle companion to a decoded *_begin/started event; carries no independent token, message, or tool fact the parser needs, so classify → dispatchEvent skips it (no handler registered).";

const CLASSIFY_SIGNAL_RATIONALE =
  "Used only as a signal to classify a bare (envelope-less) session_meta record; not surfaced on the normalized session.";

export const CODEX_PARSER_COVERAGE: CodexParserCoverage = {
  rollout_item: [
    {
      name: "session_meta",
      disposition: "decoded",
      aliases: ["session.created"],
    },
    { name: "turn_context", disposition: "decoded", aliases: ["turn.context"] },
    { name: "event_msg", disposition: "decoded", aliases: ["event"] },
    {
      name: "response_item",
      disposition: "decoded",
      aliases: ["response.item"],
    },
  ],
  response_item: [
    { name: "message", disposition: "decoded" },
    { name: "reasoning", disposition: "decoded" },
    { name: "function_call", disposition: "decoded" },
    { name: "function_call_output", disposition: "decoded" },
    { name: "local_shell_call", disposition: "decoded" },
    { name: "local_shell_call_output", disposition: "decoded" },
    { name: "custom_tool_call", disposition: "decoded" },
    { name: "custom_tool_call_output", disposition: "decoded" },
    { name: "tool_search_call", disposition: "decoded" },
  ],
  content: [
    { name: "input_text", disposition: "decoded" },
    { name: "output_text", disposition: "decoded" },
    { name: "text", disposition: "decoded" },
  ],
  session_meta: [
    { name: "cwd", disposition: "decoded", aliases: ["workdir"] },
    { name: "originator", disposition: "decoded" },
    { name: "cli_version", disposition: "decoded", aliases: ["version"] },
    { name: "git", disposition: "decoded" },
    { name: "git_branch", disposition: "decoded" },
    { name: "model", disposition: "decoded" },
    {
      name: "session_id",
      disposition: "ignored",
      rationale: CLASSIFY_SIGNAL_RATIONALE,
      aliases: ["id"],
    },
    {
      name: "instructions",
      disposition: "ignored",
      rationale: CLASSIFY_SIGNAL_RATIONALE,
    },
  ],
  turn_context: [
    { name: "model", disposition: "decoded" },
    { name: "cwd", disposition: "decoded" },
  ],
  event_msg: [
    { name: "item_completed", disposition: "decoded" },
    { name: "user_message", disposition: "decoded" },
    { name: "agent_message", disposition: "decoded" },
    { name: "agent_message_delta", disposition: "decoded" },
    { name: "agent_reasoning", disposition: "decoded" },
    { name: "agent_reasoning_section_break", disposition: "decoded" },
    { name: "token_count", disposition: "decoded" },
    { name: "token_usage_record", disposition: "decoded" },
    { name: "task_started", disposition: "decoded" },
    { name: "compacted", disposition: "decoded" },
    { name: "context_compacted", disposition: "decoded" },
    { name: "error", disposition: "decoded" },
    { name: "stream_error", disposition: "decoded" },
    { name: "exec_command_begin", disposition: "decoded" },
    { name: "patch_apply_begin", disposition: "decoded" },
    { name: "mcp_tool_call_begin", disposition: "decoded" },
    { name: "mcp_tool_call_end", disposition: "decoded" },
    {
      name: "exec_command_end",
      disposition: "ignored",
      rationale: IGNORED_LIFECYCLE_RATIONALE,
    },
    {
      name: "exec_command_output_delta",
      disposition: "ignored",
      rationale: IGNORED_LIFECYCLE_RATIONALE,
    },
    {
      name: "patch_apply_end",
      disposition: "ignored",
      rationale: IGNORED_LIFECYCLE_RATIONALE,
    },
    {
      name: "task_complete",
      disposition: "ignored",
      rationale: IGNORED_LIFECYCLE_RATIONALE,
    },
  ],
};

export type CodexInventoryDriftKind =
  | "unreviewed_addition"
  | "stale_coverage"
  | "alias_change";

export type CodexInventoryDrift = {
  kind: CodexInventoryDriftKind;
  category: CodexProtocolCategory;
  name: string;
  detail: string;
};

function aliasSet(aliases: readonly string[] | undefined): Set<string> {
  return new Set(aliases ?? []);
}

function aliasesDiffer(
  a: readonly string[] | undefined,
  b: readonly string[] | undefined
): boolean {
  const sa = aliasSet(a);
  const sb = aliasSet(b);
  if (sa.size !== sb.size) {
    return true;
  }
  for (const value of sa) {
    if (!sb.has(value)) {
      return true;
    }
  }
  return false;
}

export function diffInventoryAgainstCoverage(
  inventory: CodexProtocolInventory,
  coverage: CodexParserCoverage
): CodexInventoryDrift[] {
  const drifts: CodexInventoryDrift[] = [];
  for (const category of CODEX_PROTOCOL_CATEGORIES) {
    const inventoryEntries = inventory[category] ?? [];
    const coverageEntries = coverage[category] ?? [];
    const coverageByName = new Map(coverageEntries.map((e) => [e.name, e]));
    const inventoryByName = new Map(inventoryEntries.map((e) => [e.name, e]));

    for (const entry of inventoryEntries) {
      const covered = coverageByName.get(entry.name);
      if (!covered) {
        drifts.push({
          kind: "unreviewed_addition",
          category,
          name: entry.name,
          detail: `inventory variant "${entry.name}" has no coverage entry — wire a handler or add an explicit ignored/opaque disposition`,
        });
        continue;
      }
      if (aliasesDiffer(entry.aliases, covered.aliases)) {
        drifts.push({
          kind: "alias_change",
          category,
          name: entry.name,
          detail: `alias set for "${entry.name}" differs between inventory [${[...aliasSet(entry.aliases)].sort().join(", ")}] and coverage [${[...aliasSet(covered.aliases)].sort().join(", ")}]`,
        });
      }
    }

    for (const entry of coverageEntries) {
      if (!inventoryByName.has(entry.name)) {
        drifts.push({
          kind: "stale_coverage",
          category,
          name: entry.name,
          detail: `coverage entry "${entry.name}" is absent from the reviewed inventory — remove it or restore the variant to the pin`,
        });
      }
    }
  }
  return drifts;
}
