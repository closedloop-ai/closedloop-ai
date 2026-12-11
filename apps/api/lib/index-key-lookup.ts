import {
  hasProjectedIndexKeyShape,
  indexKeyCandidates,
  projectIndexKey,
  storedIndexKeyCandidates,
} from "./index-key-projection";

export const IndexKeyOrigin = {
  Stored: "stored",
  Wire: "wire",
} as const;
export type IndexKeyOrigin =
  (typeof IndexKeyOrigin)[keyof typeof IndexKeyOrigin];

export type IndexKeyMatch<T> = {
  record: T;
  storedKey: string;
};

export function indexKeyLookupCandidates(
  value: string,
  origin: IndexKeyOrigin = IndexKeyOrigin.Wire
): string[] {
  if (origin === IndexKeyOrigin.Stored) {
    return storedIndexKeyCandidates(value);
  }
  return indexKeyCandidates(value);
}

export async function resolveByAnyIndexKey<T>(
  value: string,
  find: (candidate: string) => Promise<T | null | undefined>,
  origin: IndexKeyOrigin = IndexKeyOrigin.Wire
): Promise<IndexKeyMatch<T> | null> {
  for (const candidate of indexKeyLookupCandidates(value, origin)) {
    const record = await find(candidate);
    if (record) {
      return { record, storedKey: candidate };
    }
  }
  return null;
}

export function normalizeStoredIndexKey(storedKey: string): string {
  if (hasProjectedIndexKeyShape(storedKey)) {
    return storedKey;
  }
  return projectIndexKey(storedKey).value;
}
