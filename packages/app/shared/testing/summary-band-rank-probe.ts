// gardener-support: test and story data, not shipped
import { SUMMARY_CARD_STRETCH_CLASS } from "@repo/app/shared/components/summary-card-row";

const SUMMARY_CARD_MIN_PROPERTY_NAME = "--summary-card-min";

export function summaryBandRankProbe(root: ParentNode): {
  readonly cards: number;
  readonly stretchingCards: number;
  readonly strips: number;
} {
  const strips = [...root.querySelectorAll<HTMLElement>("*")].filter(
    (node) => node.style.getPropertyValue(SUMMARY_CARD_MIN_PROPERTY_NAME) !== ""
  );
  const cards = strips.flatMap((strip) => [
    ...strip.querySelectorAll<HTMLElement>('[data-slot="card"]'),
  ]);
  const stretchTokens = SUMMARY_CARD_STRETCH_CLASS.split(" ");
  return {
    cards: cards.length,
    stretchingCards: cards.filter((card) =>
      stretchTokens.every((token) => card.classList.contains(token))
    ).length,
    strips: strips.length,
  };
}
