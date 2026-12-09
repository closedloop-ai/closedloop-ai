import type { NormalizedToolUse } from "../../types.js";
import {
  type HarnessAdapter,
  mcpDeclaredFromTool,
  type StructuralCategory,
} from "../evidence-model.js";

export const copilotAdapter: HarnessAdapter = {
  categorize(_tool: NormalizedToolUse): StructuralCategory | null {
    return null;
  },

  declaredFromTool: mcpDeclaredFromTool,
};
