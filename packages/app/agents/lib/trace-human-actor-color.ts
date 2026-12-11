import type { TurnItem } from "@repo/api/src/types/agent-session";
import {
  ActorTurnSide,
  actorColorForTurn,
  actorColorPairForSlot,
  UNKNOWN_ACTOR_COLOR_PAIR,
} from "@repo/app/shared/lib/actor-color-domain";

export function humanActorColor(hasUser: boolean): string {
  return actorColorForTurn(
    hasUser ? actorColorPairForSlot(0) : UNKNOWN_ACTOR_COLOR_PAIR,
    ActorTurnSide.Human
  );
}

export function withAuthorityHumanActorColor(
  items: readonly TurnItem[] | undefined,
  color: string
): readonly TurnItem[] | undefined {
  if (!items) {
    return items;
  }
  return items.map((item) =>
    item.type === "prompt" ? { ...item, actor: { ...item.actor, color } } : item
  );
}
