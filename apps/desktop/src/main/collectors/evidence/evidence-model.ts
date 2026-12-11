import type { NormalizedToolUse } from "../types.js";

export const ToolCategory = {
  ReadSearch: "read_search",
  MutateCode: "mutate_code",
  MutateDocument: "mutate_document",
  MutateScratch: "mutate_scratch",
  RunCommand: "run_command",
  TestRun: "test_run",
  GitLifecycle: "git_lifecycle",
  HumanTurn: "human_turn",
  DeclaredIntent: "declared_intent",
  DeclaredPlan: "declared_plan",
  DeclaredUtility: "declared_utility",
} as const;
export type ToolCategory = (typeof ToolCategory)[keyof typeof ToolCategory];

export type StructuralCategory = Exclude<
  ToolCategory,
  | typeof ToolCategory.HumanTurn
  | typeof ToolCategory.DeclaredIntent
  | typeof ToolCategory.DeclaredPlan
  | typeof ToolCategory.DeclaredUtility
>;

export const TOOL_CATEGORY_VALUES = [
  ToolCategory.ReadSearch,
  ToolCategory.MutateCode,
  ToolCategory.MutateDocument,
  ToolCategory.MutateScratch,
  ToolCategory.RunCommand,
  ToolCategory.TestRun,
  ToolCategory.GitLifecycle,
  ToolCategory.HumanTurn,
  ToolCategory.DeclaredIntent,
  ToolCategory.DeclaredPlan,
  ToolCategory.DeclaredUtility,
] as const satisfies readonly ToolCategory[];

export const WORKSPACE_MUTATION_CATEGORIES: ReadonlySet<ToolCategory> = new Set(
  [ToolCategory.MutateCode, ToolCategory.MutateDocument]
);

export const EvidenceLayer = {
  Declared: "declared",
  Structural: "structural",
  Linguistic: "linguistic",
} as const;
export type EvidenceLayer = (typeof EvidenceLayer)[keyof typeof EvidenceLayer];

export const DeclaredKind = {
  SlashCommand: "slash_command",
  Skill: "skill",
  McpCall: "mcp_call",
} as const;
export type DeclaredKind = (typeof DeclaredKind)[keyof typeof DeclaredKind];

export const MCP_TOOL_NAME_PREFIX = "mcp__";

export type DeclaredEvidence = {
  kind: DeclaredKind;
  name: string;
  timestamp: string | null;
  category: ToolCategory;
};

export function mcpDeclaredFromTool(
  tool: NormalizedToolUse
): DeclaredEvidence | null {
  if (tool.name.startsWith(MCP_TOOL_NAME_PREFIX)) {
    return {
      kind: DeclaredKind.McpCall,
      name: tool.name,
      timestamp: tool.timestamp,
      category: ToolCategory.DeclaredUtility,
    };
  }
  return null;
}

export const PLAN_DECLARATION_NAME_CUE =
  /\b(?:create[-_\s]?plan|exit[-_\s]?plan(?:[-_\s]?mode)?|update[-_\s]?plan|plan(?:ning|[-_\s]?mode|[-_\s]?with[-_\s]?\w+)?)\b/i;

export function declaredCategoryFor(name: string): ToolCategory {
  return PLAN_DECLARATION_NAME_CUE.test(name)
    ? ToolCategory.DeclaredPlan
    : ToolCategory.DeclaredUtility;
}

export type HarnessAdapter = {
  categorize(tool: NormalizedToolUse): StructuralCategory | null;
  declaredFromTool(tool: NormalizedToolUse): DeclaredEvidence | null;
  mutationTargets?(tool: NormalizedToolUse): string[] | null;
  isAgentStatePath?(path: string): boolean;
};

export const EVIDENCE_MODEL_VERSION = 8;

export function emptyCategoryMix(): Record<ToolCategory, number> {
  const mix = {} as Record<ToolCategory, number>;
  for (const category of Object.values(ToolCategory)) {
    mix[category] = 0;
  }
  return mix;
}

export type EvidenceUnit = {
  ms: number;
  category: ToolCategory;
  layer: EvidenceLayer;
};
