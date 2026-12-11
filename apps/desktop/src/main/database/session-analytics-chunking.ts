export function packIdsByMetadataBudget(
  idBytes: readonly { id: string; bytes: number }[],
  maxBytes: number,
  maxCount: number
): string[][] {
  const byteCap = Math.max(1, maxBytes);
  const countCap = Math.max(1, maxCount);
  const chunks: string[][] = [];
  let current: string[] = [];
  let currentBytes = 0;
  for (const { id, bytes } of idBytes) {
    const wouldExceedBytes =
      current.length > 0 && currentBytes + bytes > byteCap;
    const wouldExceedCount = current.length >= countCap;
    if (wouldExceedBytes || wouldExceedCount) {
      chunks.push(current);
      current = [];
      currentBytes = 0;
    }
    current.push(id);
    currentBytes += bytes;
  }
  if (current.length > 0) {
    chunks.push(current);
  }
  return chunks;
}
