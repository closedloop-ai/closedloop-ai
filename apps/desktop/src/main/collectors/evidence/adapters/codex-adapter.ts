import type { NormalizedToolUse } from "../../types.js";
import {
  type DeclaredEvidence,
  DeclaredKind,
  type HarnessAdapter,
  MCP_TOOL_NAME_PREFIX,
  type StructuralCategory,
  ToolCategory,
} from "../evidence-model.js";

const RUN_COMMAND_TOOLS = new Set([
  "shell",
  "local_shell_call",
  "exec_command",
]);

const MUTATE_CODE_TOOLS = new Set(["apply_patch"]);

const PATCH_FILE_DIRECTIVE_RE =
  /^\*\*\* (?:Update File|Add File|Delete File|Move to|Move File|Rename File):[ \t]*(\S.*?)[ \t]*$/;

const PATCH_ENVELOPE_RE = /^\s*\*\*\* Begin Patch\b/;

const STATE_DIR_RE =
  /(?:^|[\\/])\.codex[\\/](?:sessions|history|log|logs|archived_sessions)[\\/]/;

const PATCH_END_RE = /^\s*\*\*\* End Patch\b/;

const PATCH_LINE_SPLIT_RE = /\r?\n/;

function patchTargets(patch: string): string[] {
  const targets: string[] = [];
  for (const line of patch.split(PATCH_LINE_SPLIT_RE)) {
    if (PATCH_END_RE.test(line)) {
      break;
    }
    const match = line.match(PATCH_FILE_DIRECTIVE_RE);
    if (match) {
      targets.push(match[1]);
    }
  }
  return targets;
}

function directPath(input: Record<string, unknown>): string | null {
  const path = input.path;
  return typeof path === "string" && path.trim() && !path.includes("\n")
    ? path
    : null;
}

export const codexAdapter: HarnessAdapter = {
  categorize(tool: NormalizedToolUse): StructuralCategory | null {
    if (MUTATE_CODE_TOOLS.has(tool.name)) {
      return ToolCategory.MutateCode;
    }
    if (RUN_COMMAND_TOOLS.has(tool.name)) {
      return ToolCategory.RunCommand;
    }
    return null;
  },

  declaredFromTool(tool: NormalizedToolUse): DeclaredEvidence | null {
    if (tool.mcpServer || tool.name.startsWith(MCP_TOOL_NAME_PREFIX)) {
      const name = tool.mcpServer
        ? `${tool.mcpServer}${tool.mcpMethod ? `__${tool.mcpMethod}` : ""}`
        : tool.name;
      return {
        kind: DeclaredKind.McpCall,
        name,
        timestamp: tool.timestamp,
        category: ToolCategory.DeclaredUtility,
      };
    }
    return null;
  },

  mutationTargets(tool: NormalizedToolUse): string[] | null {
    if (!MUTATE_CODE_TOOLS.has(tool.name)) {
      return null;
    }
    if (typeof tool.input === "string" && PATCH_ENVELOPE_RE.test(tool.input)) {
      return patchTargets(tool.input);
    }
    if (tool.input && typeof tool.input === "object") {
      const input = tool.input as Record<string, unknown>;
      const patch = input.patch;
      if (typeof patch === "string" && PATCH_ENVELOPE_RE.test(patch)) {
        const path = directPath(input);
        const targets = patchTargets(patch);
        return path === null ? targets : [path, ...targets];
      }
    }
    return null;
  },

  isAgentStatePath(path: string): boolean {
    return STATE_DIR_RE.test(path);
  },
};
