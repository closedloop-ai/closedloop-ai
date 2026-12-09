import type { NormalizedToolUse } from "../../types.js";
import {
  type HarnessAdapter,
  mcpDeclaredFromTool,
  type StructuralCategory,
  ToolCategory,
} from "../evidence-model.js";

const MUTATE_CODE_TOOLS: ReadonlySet<string> = new Set(["search_replace"]);

const RUN_COMMAND_TOOLS: ReadonlySet<string> = new Set(["bash"]);

export const grokAdapter: HarnessAdapter = {
  categorize(tool: NormalizedToolUse): StructuralCategory | null {
    if (MUTATE_CODE_TOOLS.has(tool.name)) {
      return ToolCategory.MutateCode;
    }
    if (RUN_COMMAND_TOOLS.has(tool.name)) {
      return ToolCategory.RunCommand;
    }
    return null;
  },

  declaredFromTool: mcpDeclaredFromTool,
};
