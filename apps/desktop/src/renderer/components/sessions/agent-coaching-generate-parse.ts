import { z } from "zod";
import type {
  AgentCoachingTip,
  AgentCoachingTipCategory,
} from "./agent-coaching-types";

const CATEGORY_VALUES = [
  "context_management",
  "speed_of_delivery",
  "accuracy",
  "opportunity_analysis",
  "token_efficiency",
  "resilience",
  "wall_time",
  "cost",
  "capability_gap",
] as const satisfies readonly AgentCoachingTipCategory[];

const actionSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  mode: z.enum(["read_only", "draft", "confirm_then_apply"]),
  safety: z.enum(["safe", "moderate"]),
  result: z.string(),
  kind: z
    .enum(["create-new-file", "edit-existing"])
    .optional()
    .catch(undefined),
});

const tipSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  category: z.enum(CATEGORY_VALUES),
  body: z.string().min(1),
  whyItMatters: z.string(),
  evidence: z.array(z.string()),
  experiment: z.string(),
  proposedArtifact: z.string().optional(),
  detail: z.object({
    whatThisMeans: z.string(),
    howToAct: z.array(z.string()),
    whyThisRecommendation: z.string(),
    autoApply: z.string(),
  }),
  actions: z.array(actionSchema),
});

const JSON_ARRAY_PATTERN = /\[[\s\S]*\]/;

const EVENT_JSON_BLOB_PATTERN =
  /\{\s*"(?:session_id|tool_input|tool_name|toolName|command)"\s*:/;
const GARBLED_SLUG_PATTERN = /\b[a-z0-9]+(?:-[a-z0-9]+){8,}\b/;

function looksGarbled(value: string): boolean {
  return (
    EVENT_JSON_BLOB_PATTERN.test(value) || GARBLED_SLUG_PATTERN.test(value)
  );
}

function tipHasGarbledText(tip: AgentCoachingTip): boolean {
  const strings = [
    tip.title,
    tip.body,
    tip.whyItMatters,
    tip.experiment,
    tip.detail.whatThisMeans,
    tip.detail.whyThisRecommendation,
    tip.detail.autoApply,
    ...tip.evidence,
    ...tip.detail.howToAct,
    ...tip.actions.flatMap((action) => [action.label, action.result]),
  ];
  return strings.some((value) => looksGarbled(value));
}

export function parseGeneratedTips(raw: string): AgentCoachingTip[] {
  const match = raw.match(JSON_ARRAY_PATTERN);
  if (!match) {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(match[0]);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) {
    return [];
  }
  const tips: AgentCoachingTip[] = [];
  for (const candidate of parsed) {
    const result = tipSchema.safeParse(candidate);
    if (result.success && !tipHasGarbledText(result.data)) {
      tips.push(result.data);
    }
  }
  return tips;
}
