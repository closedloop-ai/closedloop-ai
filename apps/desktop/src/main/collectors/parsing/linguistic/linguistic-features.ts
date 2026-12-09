import {
  ACTIVITY_PHASE,
  type ActivityPhase,
} from "@repo/api/src/types/activity-phase";

export const MAX_PROSE_SCAN_CHARS = 20_000;

const REVIEW_CUE =
  /\b(lgtm|code review|review (?:this|the|these|my|it)|looks good|nitpick|address(?:ing)? (?:the )?(?:review )?comments?)\b/i;

const VALIDATE_CUE =
  /\b(run (?:the )?tests?|type[- ]?check|lint(?:ing)?|does it pass|make sure (?:it|this|everything) (?:works|passes)|verify that|reproduce)\b/i;

const REWORK_CUE =
  /\b(fix (?:the |this )?(?:bug|error|failing|test|regression|issue)|still (?:failing|broken)|is broken|does(?:n't| not) work|revert)\b/i;

const PLAN_CUE =
  /\b(let'?s plan|plan (?:the|this|out|for)|(?:the |an )approach|design (?:the|a|an)|think through|outline (?:the|a)|high[- ]level plan)\b/i;

const EXPLORE_CUE =
  /\b(understand (?:how|the|this|why)|investigate|how does|what does|look into|trace (?:through|the)|where (?:is|are)|figure out (?:how|what|why))\b/i;

const IMPLEMENT_CUE =
  /\b(implement|add (?:a|the|support)|build (?:the|a)|create (?:a|the)|write (?:the|a)|refactor|wire up|hook up)\b/i;

export type LinguisticRule = {
  id: string;
  phase: ActivityPhase;
  cue: string;
  pattern: RegExp;
};

export const LINGUISTIC_RULES: readonly LinguisticRule[] = [
  {
    id: "review.cue",
    phase: ACTIVITY_PHASE.Review,
    cue: "review language (lgtm, code review, address comments)",
    pattern: REVIEW_CUE,
  },
  {
    id: "validate.cue",
    phase: ACTIVITY_PHASE.Validate,
    cue: "validation language (run the tests, typecheck, lint, verify)",
    pattern: VALIDATE_CUE,
  },
  {
    id: "rework.cue",
    phase: ACTIVITY_PHASE.Rework,
    cue: "defect-fixing language (fix the bug, still failing, revert)",
    pattern: REWORK_CUE,
  },
  {
    id: "plan.cue",
    phase: ACTIVITY_PHASE.Plan,
    cue: "planning language (let's plan, approach, design the, outline)",
    pattern: PLAN_CUE,
  },
  {
    id: "explore.cue",
    phase: ACTIVITY_PHASE.Explore,
    cue: "exploration language (understand how, investigate, how does, trace)",
    pattern: EXPLORE_CUE,
  },
  {
    id: "implement.cue",
    phase: ACTIVITY_PHASE.Implement,
    cue: "implementation language (implement, add, build, refactor, wire up)",
    pattern: IMPLEMENT_CUE,
  },
];

export type LinguisticSignal = {
  ruleId: string;
  phase: ActivityPhase;
  cue: string;
};

export function detectLinguisticSignal(
  text: string | null | undefined
): LinguisticSignal | null {
  if (!text) {
    return null;
  }
  const scanned =
    text.length > MAX_PROSE_SCAN_CHARS
      ? text.slice(0, MAX_PROSE_SCAN_CHARS)
      : text;
  for (const rule of LINGUISTIC_RULES) {
    if (rule.pattern.test(scanned)) {
      return { ruleId: rule.id, phase: rule.phase, cue: rule.cue };
    }
  }
  return null;
}
