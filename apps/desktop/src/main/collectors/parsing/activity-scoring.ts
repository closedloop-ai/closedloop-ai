import {
  ACTIVITY_PHASE,
  type ActivityPhase,
} from "@repo/api/src/types/activity-phase";
import { EvidenceLayer, ToolCategory } from "../evidence/evidence-model.js";
import { ACTIVE_PHASE_ORDER } from "./activity-taxonomy.js";

export type ActivityCategoryCounts = Record<ToolCategory, number>;

type WindowScore = {
  phase: ActivityPhase;
  confidence: number;
  layers: EvidenceLayer[];
};

const WEIGHT_MUTATE = 3;
const WEIGHT_MUTATE_DOCUMENT = 1;
const WEIGHT_RUN_SUPPORT = 1;
const WEIGHT_READ = 2;
const WEIGHT_TEST = 3;
const WEIGHT_HUMAN = 1;
const WEIGHT_DECLARE = 2;

export const ACTIVITY_CONFIDENCE_FLOOR = 0.5;

const DECLARED_CONFIDENCE_BOOST = 0.15;

const MASS_SATURATION = 3;
const MASS_FLOOR_SCALE = 0.6;
const SINGLE_LAYER_CONFIDENCE_CAP = 0.7;

function implementScore(counts: ActivityCategoryCounts): number {
  const mutate = counts[ToolCategory.MutateCode];
  const document = counts[ToolCategory.MutateDocument];
  if (mutate === 0 && document === 0) {
    return 0;
  }
  const support = Math.min(counts[ToolCategory.RunCommand], mutate);
  return (
    WEIGHT_MUTATE * mutate +
    WEIGHT_MUTATE_DOCUMENT * document +
    WEIGHT_RUN_SUPPORT * support
  );
}

function exploreScore(counts: ActivityCategoryCounts): number {
  return WEIGHT_READ * counts[ToolCategory.ReadSearch];
}

function validateScore(counts: ActivityCategoryCounts): number {
  return WEIGHT_TEST * counts[ToolCategory.TestRun];
}

function planScore(counts: ActivityCategoryCounts): number {
  if (counts[ToolCategory.MutateCode] > 0) {
    return 0;
  }
  if (counts[ToolCategory.DeclaredPlan] === 0) {
    return 0;
  }
  return (
    WEIGHT_HUMAN * counts[ToolCategory.HumanTurn] +
    WEIGHT_DECLARE * counts[ToolCategory.DeclaredPlan]
  );
}

const PHASE_SCORERS = {
  [ACTIVITY_PHASE.Explore]: exploreScore,
  [ACTIVITY_PHASE.Plan]: planScore,
  [ACTIVITY_PHASE.Implement]: implementScore,
  [ACTIVITY_PHASE.Validate]: validateScore,
} as const;

function hasStructuralSignal(counts: ActivityCategoryCounts): boolean {
  return (
    counts[ToolCategory.ReadSearch] > 0 ||
    counts[ToolCategory.MutateCode] > 0 ||
    counts[ToolCategory.MutateDocument] > 0 ||
    counts[ToolCategory.TestRun] > 0 ||
    counts[ToolCategory.GitLifecycle] > 0 ||
    counts[ToolCategory.HumanTurn] > 0
  );
}

function hasDeclaredSignal(counts: ActivityCategoryCounts): boolean {
  return (
    counts[ToolCategory.DeclaredIntent] > 0 ||
    counts[ToolCategory.DeclaredPlan] > 0
  );
}

function contributingLayers(counts: ActivityCategoryCounts): EvidenceLayer[] {
  const layers: EvidenceLayer[] = [];
  if (hasDeclaredSignal(counts)) {
    layers.push(EvidenceLayer.Declared);
  }
  if (hasStructuralSignal(counts)) {
    layers.push(EvidenceLayer.Structural);
  }
  return layers;
}

function clamp01(value: number): number {
  if (value < 0) {
    return 0;
  }
  if (value > 1) {
    return 1;
  }
  return value;
}

function winnerAndRunnerUp(scores: readonly number[]): {
  winnerIdx: number;
  winner: number;
  runnerUp: number;
} {
  let winnerIdx = 0;
  for (let i = 1; i < scores.length; i++) {
    if (scores[i] > scores[winnerIdx]) {
      winnerIdx = i;
    }
  }
  let runnerUp = 0;
  for (let i = 0; i < scores.length; i++) {
    if (i !== winnerIdx && scores[i] > runnerUp) {
      runnerUp = scores[i];
    }
  }
  return { winnerIdx, winner: scores[winnerIdx], runnerUp };
}

const NON_CORROBORATING_CATEGORIES: ReadonlySet<ToolCategory> = new Set([
  ToolCategory.DeclaredUtility,
  ToolCategory.RunCommand,
  ToolCategory.MutateScratch,
]);

function evidenceMass(counts: ActivityCategoryCounts): number {
  let mass = 0;
  for (const category of Object.values(ToolCategory)) {
    if (NON_CORROBORATING_CATEGORIES.has(category)) {
      continue;
    }
    mass += counts[category];
  }
  return mass;
}

function temperedConfidence(
  counts: ActivityCategoryCounts,
  margin: number,
  boost: number,
  layerCount: number
): number {
  const mass = evidenceMass(counts);
  const massScale = mass / (mass + MASS_SATURATION);
  const massFactor = MASS_FLOOR_SCALE + (1 - MASS_FLOOR_SCALE) * massScale;
  let confidence = margin * massFactor + boost;
  if (layerCount <= 1) {
    confidence = Math.min(confidence, SINGLE_LAYER_CONFIDENCE_CAP);
  }
  return clamp01(confidence);
}

export function scoreWindow(counts: ActivityCategoryCounts): WindowScore {
  const scores = ACTIVE_PHASE_ORDER.map((phase) =>
    PHASE_SCORERS[phase](counts)
  );
  const layers = contributingLayers(counts);
  const { winnerIdx, winner, runnerUp } = winnerAndRunnerUp(scores);
  if (winner === 0) {
    return { phase: ACTIVITY_PHASE.Other, confidence: 0, layers };
  }
  const margin = (winner - runnerUp) / winner;
  const boost = hasDeclaredSignal(counts) ? DECLARED_CONFIDENCE_BOOST : 0;
  const confidence = temperedConfidence(counts, margin, boost, layers.length);
  if (clamp01(margin + boost) < ACTIVITY_CONFIDENCE_FLOOR) {
    return { phase: ACTIVITY_PHASE.Other, confidence, layers };
  }
  return { phase: ACTIVE_PHASE_ORDER[winnerIdx], confidence, layers };
}
