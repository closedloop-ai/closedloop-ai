import type { AgentCoachingGroundedMetrics } from "./agent-coaching-types";

export type CodingWrappedCard = {
  id: string;
  label: string;
  value: string;
  caption?: string;
};

const PERCENT = 100;
const MODEL_SHARE_MIN_TO_SHOW = 0.01;
const PROMPT_PREVIEW_MAX_CHARS = 64;
const NIGHT_OWL_HEADLINE_THRESHOLD = 0.25;

function toPercent(ratio: number): string {
  return `${Math.round(ratio * PERCENT)}%`;
}

function modelCard(
  modelMix: AgentCoachingGroundedMetrics["modelMix"]
): CodingWrappedCard | null {
  if (!modelMix || modelMix.length === 0) {
    return null;
  }
  const [top] = modelMix;
  if (top.share < MODEL_SHARE_MIN_TO_SHOW) {
    return null;
  }
  return {
    caption: `${toPercent(top.share)} of your tokens across ${top.sessions} ${
      top.sessions === 1 ? "session" : "sessions"
    }`,
    id: "wrapped-top-model",
    label: "Top model",
    value: top.model,
  };
}

function cadenceCard(
  sessionCadence: AgentCoachingGroundedMetrics["sessionCadence"]
): CodingWrappedCard | null {
  if (!sessionCadence) {
    return null;
  }
  if (sessionCadence.nightOwlRatio >= NIGHT_OWL_HEADLINE_THRESHOLD) {
    return {
      caption: sessionCadence.label,
      id: "wrapped-cadence",
      label: "After midnight",
      value: toPercent(sessionCadence.nightOwlRatio),
    };
  }
  return {
    id: "wrapped-cadence",
    label: "When you code",
    value: sessionCadence.label,
  };
}

function planModeCard(
  planModeRatio: AgentCoachingGroundedMetrics["planModeRatio"]
): CodingWrappedCard | null {
  if (planModeRatio == null) {
    return null;
  }
  return {
    caption: "of sessions started with a plan",
    id: "wrapped-plan-mode",
    label: "Plan mode",
    value: toPercent(planModeRatio),
  };
}

function topPromptCard(
  topPrompts: AgentCoachingGroundedMetrics["topPrompts"]
): CodingWrappedCard | null {
  if (!topPrompts || topPrompts.prompts.length === 0) {
    return null;
  }
  const [top] = topPrompts.prompts;
  const preview =
    top.text.length > PROMPT_PREVIEW_MAX_CHARS
      ? `${top.text.slice(0, PROMPT_PREVIEW_MAX_CHARS).trimEnd()}…`
      : top.text;
  return {
    caption: `asked ${top.count} ${top.count === 1 ? "time" : "times"}`,
    id: "wrapped-top-prompt",
    label: "Top prompt",
    value: preview,
  };
}

export function buildWrappedCards(
  metrics: AgentCoachingGroundedMetrics | null
): CodingWrappedCard[] {
  if (!metrics) {
    return [];
  }
  const candidates = [
    modelCard(metrics.modelMix),
    cadenceCard(metrics.sessionCadence),
    planModeCard(metrics.planModeRatio),
    topPromptCard(metrics.topPrompts),
  ];
  return candidates.filter((card): card is CodingWrappedCard => card !== null);
}
