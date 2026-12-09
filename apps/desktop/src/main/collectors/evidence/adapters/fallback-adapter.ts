import type { NormalizedToolUse } from "../../types.js";
import {
  type DeclaredEvidence,
  DeclaredKind,
  type HarnessAdapter,
  mcpDeclaredFromTool,
  type StructuralCategory,
  ToolCategory,
} from "../evidence-model.js";

export const fallbackAdapter: HarnessAdapter = {
  categorize(_tool: NormalizedToolUse): StructuralCategory | null {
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
};
