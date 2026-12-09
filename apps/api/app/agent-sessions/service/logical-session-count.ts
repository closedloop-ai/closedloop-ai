export function countLogicalSessions(
  sessionIds: Iterable<string>,
  canonicalById: ReadonlyMap<string, string>
): number {
  const logical = new Set<string>();
  for (const id of sessionIds) {
    logical.add(canonicalById.get(id) ?? id);
  }
  return logical.size;
}
