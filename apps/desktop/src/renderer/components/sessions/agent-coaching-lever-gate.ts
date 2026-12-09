import type { AgentCoachingLever } from "./agent-coaching-scoring";

const COACHING_LEVER_REGISTRY: Record<AgentCoachingLever, true> = {
  capability_gap: true,
  context_hygiene: true,
  cost: true,
  harness_routing: true,
  resilience: true,
  reuse: true,
  test_sequencing: true,
  wall_time: true,
};

export const ALL_COACHING_LEVERS = Object.keys(
  COACHING_LEVER_REGISTRY
) as AgentCoachingLever[];

const CONTEXT_MIN_AVG_EVENTS = 50;
const CONTEXT_MIN_AVG_TOKENS = 15_000;
const TEST_SEQUENCING_MIN_DELEGATIONS = 3;
const HARNESS_ROUTING_MIN_DISTINCT_MODES = 2;
const WALL_TIME_MIN_SECONDS = 600;
const COST_MIN_TOKENS = 50_000;
const COST_MIN_ESTIMATED_USD = 5;

export type ContextLeverSignals = {
  totalSessions: number;
  averageEvents: number;
  averageTokens: number;
};

export type ReuseLeverSignals = {
  hasReusableCommandCandidate: boolean;
  skillCount: number;
  hasShellTool: boolean;
};

export type TestSequencingLeverSignals = {
  generalCount: number;
  testCount: number;
};

export type CostLeverSignals = {
  totalTokens: number;
  estimatedCostUsd: number | null;
};

export function contextLeverWarranted(signals: ContextLeverSignals): boolean {
  return (
    signals.totalSessions > 0 &&
    (signals.averageEvents >= CONTEXT_MIN_AVG_EVENTS ||
      signals.averageTokens >= CONTEXT_MIN_AVG_TOKENS)
  );
}

export function reuseLeverWarranted(signals: ReuseLeverSignals): boolean {
  return (
    signals.hasReusableCommandCandidate ||
    signals.skillCount > 0 ||
    signals.hasShellTool
  );
}

export function testSequencingLeverWarranted(
  signals: TestSequencingLeverSignals
): boolean {
  return (
    signals.generalCount >= TEST_SEQUENCING_MIN_DELEGATIONS ||
    signals.testCount >= TEST_SEQUENCING_MIN_DELEGATIONS
  );
}

export function harnessRoutingLeverWarranted(distinctModes: number): boolean {
  return distinctModes >= HARNESS_ROUTING_MIN_DISTINCT_MODES;
}

export function resilienceLeverWarranted(hasPeakFrustration: boolean): boolean {
  return hasPeakFrustration;
}

export function wallTimeLeverWarranted(
  avgSessionDurationSec: number | null
): boolean {
  return (
    avgSessionDurationSec != null &&
    avgSessionDurationSec >= WALL_TIME_MIN_SECONDS
  );
}

export function costLeverWarranted(signals: CostLeverSignals): boolean {
  if (signals.totalTokens < COST_MIN_TOKENS) {
    return false;
  }
  return (
    signals.estimatedCostUsd == null ||
    signals.estimatedCostUsd >= COST_MIN_ESTIMATED_USD
  );
}

export function capabilityGapLeverWarranted(
  hasCapabilityGap: boolean
): boolean {
  return hasCapabilityGap;
}

export type LeverSignals = {
  context: ContextLeverSignals;
  reuse: ReuseLeverSignals;
  testSequencing: TestSequencingLeverSignals;
  harnessDistinctModes: number;
  hasPeakFrustration: boolean;
  avgSessionDurationSec: number | null;
  cost: CostLeverSignals;
  hasCapabilityGap: boolean;
};

export function leverWarranted(
  lever: AgentCoachingLever,
  signals: LeverSignals
): boolean {
  switch (lever) {
    case "context_hygiene":
      return contextLeverWarranted(signals.context);
    case "reuse":
      return reuseLeverWarranted(signals.reuse);
    case "test_sequencing":
      return testSequencingLeverWarranted(signals.testSequencing);
    case "harness_routing":
      return harnessRoutingLeverWarranted(signals.harnessDistinctModes);
    case "resilience":
      return resilienceLeverWarranted(signals.hasPeakFrustration);
    case "wall_time":
      return wallTimeLeverWarranted(signals.avgSessionDurationSec);
    case "cost":
      return costLeverWarranted(signals.cost);
    case "capability_gap":
      return capabilityGapLeverWarranted(signals.hasCapabilityGap);
    default: {
      const _exhaustive: never = lever;
      return Boolean(_exhaustive);
    }
  }
}
