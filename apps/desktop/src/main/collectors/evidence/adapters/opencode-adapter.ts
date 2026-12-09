import type { NormalizedToolUse } from "../../types.js";
import {
  type HarnessAdapter,
  mcpDeclaredFromTool,
  type StructuralCategory,
  ToolCategory,
} from "../evidence-model.js";

const PATCH_TOOL_NAME = "patch";

export const opencodeAdapter: HarnessAdapter = {
  categorize(tool: NormalizedToolUse): StructuralCategory | null {
    if (tool.name === PATCH_TOOL_NAME || tool.diffDelta != null) {
      return ToolCategory.MutateCode;
    }
    return null;
  },

  declaredFromTool: mcpDeclaredFromTool,
};

export const OPENCODE_WRITE_TOOL_NAME = "write";

export const OPENCODE_DEFAULT_TOOL_NAME = "opencode_tool";
