export function orderRowsBy<T extends { id: string }>(
  rows: T[],
  orderedIds: string[]
): T[] {
  return orderRowsByIdFrom(
    new Map(rows.map((row) => [row.id, row])),
    orderedIds
  );
}

export function orderRowsByIdFrom<T>(
  rowsById: ReadonlyMap<string, T>,
  orderedIds: string[]
): T[] {
  const ordered: T[] = [];
  for (const id of orderedIds) {
    const row = rowsById.get(id);
    if (row) {
      ordered.push(row);
    }
  }
  return ordered;
}
