import { DEFAULT_HUMAN_ACTOR_COLOR_TOKEN } from "@repo/api/src/agent-session-user-color";
import {
  CHART_COLOR_PAIR_TOKEN_INDEXES,
  CHART_OTHER_SERIES_COLOR,
  type ChartColorPair,
  chartColorPair,
  chartColorPairForColor,
} from "@repo/design-system/components/ui/chart-colors";

export const ActorTurnSide = {
  Human: "human",
  Agent: "agent",
} as const;
export type ActorTurnSide = (typeof ActorTurnSide)[keyof typeof ActorTurnSide];

export const UNKNOWN_ACTOR_COLOR_PAIR: ChartColorPair = {
  base: CHART_OTHER_SERIES_COLOR,
  soft: CHART_OTHER_SERIES_COLOR,
  strong: chartColorPairForColor(DEFAULT_HUMAN_ACTOR_COLOR_TOKEN).strong,
};

const ADDITIONAL_ACTOR_SEATS = Math.max(
  1,
  CHART_COLOR_PAIR_TOKEN_INDEXES.length - 1
);

export function actorColorPairForSlot(
  slot: number | null | undefined,
  paletteOffset = 0
): ChartColorPair {
  if (slot == null || !Number.isFinite(slot) || slot < 0) {
    return UNKNOWN_ACTOR_COLOR_PAIR;
  }
  const seat = Math.trunc(slot);
  if (seat === 0) {
    return chartColorPair(0);
  }
  return chartColorPair(
    ((seat - 1 + paletteOffset) % ADDITIONAL_ACTOR_SEATS) + 1
  );
}

export function actorColorForTurn(
  pair: ChartColorPair,
  side: ActorTurnSide
): string {
  return side === ActorTurnSide.Human ? pair.soft : pair.strong;
}
