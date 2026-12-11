export type EvidenceAuthor = {
  key: string;
  name: string;
  evidenceAt: Date;
};

export function compareByEvidenceTime(
  a: EvidenceAuthor,
  b: EvidenceAuthor
): number {
  const byTime = a.evidenceAt.getTime() - b.evidenceAt.getTime();
  if (byTime !== 0) {
    return byTime;
  }
  if (a.key === b.key) {
    return 0;
  }
  return a.key < b.key ? -1 : 1;
}

export function earliestAuthorsByHash(
  rows: Iterable<{ hash: string; author: EvidenceAuthor }>
): Map<string, EvidenceAuthor[]> {
  const byHash = new Map<string, Map<string, EvidenceAuthor>>();
  for (const { hash, author } of rows) {
    const authors = byHash.get(hash) ?? new Map<string, EvidenceAuthor>();
    const known = authors.get(author.key);
    if (!known || compareByEvidenceTime(author, known) < 0) {
      authors.set(author.key, author);
    }
    byHash.set(hash, authors);
  }
  return new Map(
    [...byHash].map(([hash, authors]) => [
      hash,
      [...authors.values()].sort(compareByEvidenceTime),
    ])
  );
}
