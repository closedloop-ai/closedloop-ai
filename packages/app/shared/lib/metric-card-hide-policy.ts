export type MetricCardHideCandidate<TId> = {
  id: TId;
  notComputable: boolean;
};

export function hiddenMetricCardIds<TId>({
  cards,
  enabled,
}: {
  cards: readonly MetricCardHideCandidate<TId>[];
  enabled: boolean;
}): ReadonlySet<TId> {
  if (!enabled) {
    return new Set();
  }
  const hidden = cards.filter((card) => card.notComputable);
  if (hidden.length === cards.length) {
    return new Set();
  }
  return new Set(hidden.map((card) => card.id));
}
