export function isReplayedTranscriptEntry(
  seenEntryUuids: Set<string>,
  entry: Record<string, unknown>
): boolean {
  const uuid =
    typeof entry.uuid === "string" && entry.uuid.length > 0 ? entry.uuid : null;
  if (!uuid) {
    return false;
  }
  if (seenEntryUuids.has(uuid)) {
    return true;
  }
  seenEntryUuids.add(uuid);
  return false;
}
