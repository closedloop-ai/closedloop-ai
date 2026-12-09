import type { NormalizedToolUse } from "../../types.js";
import {
  type DeclaredEvidence,
  DeclaredKind,
  type HarnessAdapter,
  mcpDeclaredFromTool,
  type StructuralCategory,
  ToolCategory,
} from "../evidence-model.js";
import { isUnderTempRoot } from "../mutation-kind.js";

const READ_SEARCH_TOOLS = new Set([
  "Read",
  "Grep",
  "Glob",
  "LS",
  "NotebookRead",
  "WebFetch",
  "WebSearch",
]);

const MUTATE_CODE_TOOLS = new Set([
  "Edit",
  "Write",
  "MultiEdit",
  "NotebookEdit",
]);

const RUN_COMMAND_TOOLS = new Set(["Bash"]);

const STATE_DIR_RE =
  /(?:^|[\\/])\.claude[\\/](?:projects|todos|shell-snapshots|statsig)[\\/]/;

const TEMP_SCRATCH_RE = /(?:^|[\\/])claude-\d+[\\/](?:.*[\\/])?scratchpad[\\/]/;

export const claudeAdapter: HarnessAdapter = {
  categorize(tool: NormalizedToolUse): StructuralCategory | null {
    if (READ_SEARCH_TOOLS.has(tool.name)) {
      return ToolCategory.ReadSearch;
    }
    if (MUTATE_CODE_TOOLS.has(tool.name)) {
      return ToolCategory.MutateCode;
    }
    if (RUN_COMMAND_TOOLS.has(tool.name)) {
      return ToolCategory.RunCommand;
    }
    return null;
  },

  declaredFromTool(tool: NormalizedToolUse): DeclaredEvidence | null {
    if (tool.skillName) {
      return {
        kind: DeclaredKind.Skill,
        name: tool.skillName,
        timestamp: tool.timestamp,
        category: ToolCategory.DeclaredUtility,
      };
    }
    return mcpDeclaredFromTool(tool);
  },

  isAgentStatePath(path: string): boolean {
    return (
      STATE_DIR_RE.test(path) ||
      (isUnderTempRoot(path) && TEMP_SCRATCH_RE.test(path))
    );
  },
};
