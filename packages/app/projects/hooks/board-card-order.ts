export function orderBoardCards<Card extends { artifact: { id: string } }>(
  cards: readonly Card[],
  rootIds: readonly string[]
): Card[] {
  const orderById = new Map(rootIds.map((id, index) => [id, index]));
  return cards
    .map((card, index) => ({ card, index }))
    .sort((left, right) => {
      const leftOrder = orderById.get(left.card.artifact.id);
      const rightOrder = orderById.get(right.card.artifact.id);
      if (leftOrder === undefined || rightOrder === undefined) {
        return left.index - right.index;
      }
      return leftOrder - rightOrder || left.index - right.index;
    })
    .map(({ card }) => card);
}
