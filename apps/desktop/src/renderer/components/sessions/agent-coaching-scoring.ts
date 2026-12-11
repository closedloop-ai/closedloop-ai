import { formatDateForInput } from "@repo/app/shared/lib/date-utils";
import { summarizeLookback } from "./agent-coaching-lookback";
import type {
  AgentCoachingFeedbackEvent,
  AgentCoachingGroundedMetrics,
  AgentCoachingInput,
  AgentCoachingTip,
  AgentCoachingTipCategory,
} from "./agent-coaching-types";

export type AgentCoachingCandidate = {
  tip: AgentCoachingTip;
  impactScore: number;
  lever: AgentCoachingLever;
};

export type AgentCoachingLever =
  | "context_hygiene"
  | "reuse"
  | "test_sequencing"
  | "harness_routing"
  | "resilience"
  | "wall_time"
  | "cost"
  | "capability_gap";

export function feedbackAdjustment(
  category: AgentCoachingTipCategory,
  feedback: AgentCoachingFeedbackEvent[],
  today: string
): number {
  let adjustment = 0;
  for (const event of feedback) {
    if (toDayKey(new Date(event.createdAt)) === today) {
      continue;
    }
    if (event.category !== category) {
      continue;
    }
    if (event.action === "details_opened") {
      adjustment += FEEDBACK_OPENED_BONUS;
    } else if (event.action === "action_clicked") {
      adjustment += FEEDBACK_ACTED_BONUS;
    } else if (event.action === "dismissed") {
      adjustment += FEEDBACK_DISMISSED_PENALTY;
    }
  }
  return adjustment;
}

export function rankCandidatePool(
  candidates: AgentCoachingCandidate[],
  limit: number
): AgentCoachingTip[] {
  const byImpactDesc = [...candidates].sort(compareByImpactDesc);
  const seenLevers = new Set<AgentCoachingLever>();
  const diverse: AgentCoachingCandidate[] = [];
  for (const candidate of byImpactDesc) {
    if (seenLevers.has(candidate.lever)) {
      continue;
    }
    seenLevers.add(candidate.lever);
    diverse.push(candidate);
    if (diverse.length >= limit) {
      break;
    }
  }
  return diverse.map((candidate) => candidate.tip);
}

export type FeedbackInsights = Record<
  AgentCoachingTipCategory,
  { dismissed: number; opened: number; acted: number }
>;

export type FeedbackFollowUp = { prefix: string; why: string };

export function emptyFeedbackInsights(): FeedbackInsights {
  return {
    accuracy: { acted: 0, dismissed: 0, opened: 0 },
    capability_gap: { acted: 0, dismissed: 0, opened: 0 },
    context_management: { acted: 0, dismissed: 0, opened: 0 },
    cost: { acted: 0, dismissed: 0, opened: 0 },
    opportunity_analysis: { acted: 0, dismissed: 0, opened: 0 },
    resilience: { acted: 0, dismissed: 0, opened: 0 },
    speed_of_delivery: { acted: 0, dismissed: 0, opened: 0 },
    token_efficiency: { acted: 0, dismissed: 0, opened: 0 },
    wall_time: { acted: 0, dismissed: 0, opened: 0 },
  };
}

export function summarizeFeedback(
  feedback: AgentCoachingFeedbackEvent[],
  today: string
): FeedbackInsights {
  const insights = emptyFeedbackInsights();
  for (const event of feedback) {
    if (toDayKey(new Date(event.createdAt)) === today) {
      continue;
    }
    const bucket = insights[event.category];
    if (!bucket) {
      continue;
    }
    if (event.action === "dismissed") {
      bucket.dismissed += 1;
    } else if (event.action === "details_opened") {
      bucket.opened += 1;
    } else if (event.action === "action_clicked") {
      bucket.acted += 1;
    }
  }
  return insights;
}

export function feedbackFollowUp(
  category: AgentCoachingTipCategory,
  feedbackInsights: FeedbackInsights
): FeedbackFollowUp {
  return followUpFromTally(feedbackInsights[category]);
}

export function tipFollowUp(
  tipId: string,
  feedback: AgentCoachingFeedbackEvent[],
  generatedAt: Date
): FeedbackFollowUp {
  const today = toDayKey(generatedAt);
  const tally = { acted: 0, dismissed: 0, opened: 0 };
  for (const event of feedback) {
    if (event.tipId !== tipId) {
      continue;
    }
    if (toDayKey(new Date(event.createdAt)) === today) {
      continue;
    }
    if (event.action === "action_clicked") {
      tally.acted += 1;
    } else if (event.action === "details_opened") {
      tally.opened += 1;
    } else if (event.action === "dismissed") {
      tally.dismissed += 1;
    }
  }
  return followUpFromTally(tally);
}

function followUpFromTally(tally: {
  acted: number;
  opened: number;
  dismissed: number;
}): FeedbackFollowUp {
  if (tally.acted > 0) {
    return {
      prefix: "Follow-up from yesterday's action: ",
      why: "Because you acted on this coaching area before, today's recommendation advances it to the next concrete step. ",
    };
  }
  if (tally.opened > 0) {
    return {
      prefix:
        "You opened details on this coaching area before, so here's the next step: ",
      why: "Prior detail engagement is treated as interest, so this tip is generated as a more specific follow-up rather than a repeat. ",
    };
  }
  if (tally.dismissed > 0) {
    return {
      prefix: "Reframed after prior dismissal: ",
      why: "A previous dismissal lowers confidence in the generic version, so this recommendation is narrower and evidence-first. ",
    };
  }
  return { prefix: "", why: "" };
}

export function toCandidate(
  tip: AgentCoachingTip,
  lever: AgentCoachingLever,
  rawDimensionScore: number,
  input: AgentCoachingInput
): AgentCoachingCandidate {
  return {
    tip,
    lever,
    impactScore: candidateImpactScore(
      rawDimensionScore,
      tip.category,
      input.feedback,
      toDayKey(input.generatedAt)
    ),
  };
}

export function candidateImpactScore(
  rawDimensionScore: number,
  category: AgentCoachingTipCategory,
  feedback: AgentCoachingFeedbackEvent[],
  today: string
): number {
  const adjusted =
    rawDimensionScore + feedbackAdjustment(category, feedback, today);
  return Math.max(0, adjusted);
}

export function candidateMetrics(
  input: AgentCoachingInput
): AgentCoachingGroundedMetrics {
  return summarizeLookback(input);
}

export function contextImpactScore(
  averageEvents: number,
  averageTokens: number,
  metrics: AgentCoachingGroundedMetrics
): number {
  const eventPressure = clampUnit((averageEvents - 50) / 250) * 40;
  const tokenPressure = clampUnit((averageTokens - 15_000) / 60_000) * 40;
  const corpusPressure = clampUnit(metrics.sessionsAnalyzed / 40) * 20;
  return clampScore(eventPressure + tokenPressure + corpusPressure);
}

export function reuseImpactScore(
  repeatedCount: number,
  skillCount: number,
  metrics: AgentCoachingGroundedMetrics
): number {
  const repeatPressure = clampUnit(repeatedCount / 12) * 55;
  const skillPressure = clampUnit(skillCount / 30) * 25;
  const familyPressure =
    clampUnit(metrics.repeatedCommandFamilies.length / 4) * 20;
  return clampScore(repeatPressure + skillPressure + familyPressure);
}

export function reuseSkillImpactScore(
  observedCalls: number,
  savingsPercent: number,
  metrics: AgentCoachingGroundedMetrics
): number {
  const callPressure = clampUnit(observedCalls / 12) * 45;
  const savingsPressure = clampUnit(savingsPercent / 70) * 35;
  const unwrapped = metrics.unwrappedShellCommandRatio ?? 0;
  const unwrappedPressure = clampUnit(unwrapped) * 20;
  return clampScore(callPressure + savingsPressure + unwrappedPressure);
}

export function testSequencingImpactScore(
  generalCount: number,
  testCount: number
): number {
  const total = generalCount + testCount;
  if (total === 0) {
    return 0;
  }
  const skew = clampUnit((generalCount - testCount) / total);
  if (skew === 0) {
    return 0;
  }
  const volume = clampUnit(total / 20);
  return clampScore(skew * (60 + volume * 40));
}

export function harnessRoutingImpactScore(distinctSignals: number): number {
  return clampScore(clampUnit(distinctSignals / 5) * 100);
}

export function resilienceImpactScore(
  textFrustrationScore: number,
  nearbyErrorCount: number
): number {
  const intensity = clampUnit(textFrustrationScore / 8) * 70;
  const errorPressure = clampUnit(nearbyErrorCount / 5) * 30;
  return clampScore(intensity + errorPressure);
}

export function wallTimeImpactScore(avgDurationSec: number): number {
  const minutes = avgDurationSec / 60;
  return clampScore(clampUnit((minutes - 10) / 50) * 100);
}

export function costImpactScore(
  totalTokens: number,
  estimatedCostUsd: number | null
): number {
  const tokenPressure = clampUnit(totalTokens / 2_000_000) * 60;
  const dollarPressure =
    estimatedCostUsd == null ? 0 : clampUnit(estimatedCostUsd / 200) * 40;
  return clampScore(tokenPressure + dollarPressure);
}

export function capabilityGapImpactScore(
  adoptionShortfall: number,
  benefitVolume: number
): number {
  const shortfall = clampUnit(adoptionShortfall);
  const volume = clampUnit(benefitVolume);
  return clampScore(shortfall * (60 + volume * 40));
}

const FEEDBACK_OPENED_BONUS = 6;
const FEEDBACK_ACTED_BONUS = 8;
const FEEDBACK_DISMISSED_PENALTY = -10;

function clampUnit(value: number): number {
  if (Number.isNaN(value)) {
    return 0;
  }
  return Math.max(0, Math.min(1, value));
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, value));
}

function compareByImpactDesc(
  a: AgentCoachingCandidate,
  b: AgentCoachingCandidate
): number {
  return (
    b.impactScore - a.impactScore || a.tip.title.localeCompare(b.tip.title)
  );
}

function toDayKey(date: Date): string {
  return formatDateForInput(date);
}

const CATEGORY_LEVER: Record<AgentCoachingTipCategory, AgentCoachingLever> = {
  accuracy: "test_sequencing",
  capability_gap: "capability_gap",
  context_management: "context_hygiene",
  cost: "cost",
  opportunity_analysis: "harness_routing",
  resilience: "resilience",
  speed_of_delivery: "reuse",
  token_efficiency: "reuse",
  wall_time: "wall_time",
};

export function leverForCategory(
  category: AgentCoachingTipCategory
): AgentCoachingLever {
  return CATEGORY_LEVER[category];
}

export function categoriesForWarrantedLevers(
  warrantedLevers: ReadonlySet<AgentCoachingLever>
): AgentCoachingTipCategory[] {
  const categories: AgentCoachingTipCategory[] = [];
  for (const category of Object.keys(
    CATEGORY_LEVER
  ) as AgentCoachingTipCategory[]) {
    if (warrantedLevers.has(CATEGORY_LEVER[category])) {
      categories.push(category);
    }
  }
  return categories;
}

export function categoryLeverContractEntries(): [
  AgentCoachingTipCategory,
  AgentCoachingLever,
][] {
  return (Object.keys(CATEGORY_LEVER) as AgentCoachingTipCategory[]).map(
    (category) => [category, CATEGORY_LEVER[category]]
  );
}

export function dedupeGeneratedTipsByLever(
  tips: AgentCoachingTip[],
  limit: number
): AgentCoachingTip[] {
  const seenLevers = new Set<AgentCoachingLever>();
  const diverse: AgentCoachingTip[] = [];
  for (const tip of tips) {
    const lever = CATEGORY_LEVER[tip.category];
    if (seenLevers.has(lever)) {
      continue;
    }
    seenLevers.add(lever);
    diverse.push(tip);
    if (diverse.length >= limit) {
      break;
    }
  }
  return diverse;
}
