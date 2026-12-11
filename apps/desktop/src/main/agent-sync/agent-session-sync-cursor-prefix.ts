export type CursorPrefixBoundary = {
  observedTopUpdatedAt: string;
  observedIdsAtTopUpdatedAt: ReadonlySet<string>;
};

const EMPTY_TIED_TOP_IDS: ReadonlySet<string> = Object.freeze(
  new Set<string>()
) as ReadonlySet<string>;

export type CursorPrefixInput = {
  unackedIds: readonly string[];
  queuedUpdatedAtById: ReadonlyMap<string, string>;
  observedTopUpdatedAt: string | null;
  observedIdsAtTopUpdatedAt: ReadonlySet<string>;
  lastPersistedTopUpdatedAt: string | null;
};

export function resolveCursorPrefixBoundary(
  input: CursorPrefixInput
): CursorPrefixBoundary | null {
  if (input.observedTopUpdatedAt === null) {
    return null;
  }
  const oldestUnacked = scanOldestUnacked(input);
  if (oldestUnacked === undefined) {
    return null;
  }
  if (oldestUnacked === null) {
    return {
      observedTopUpdatedAt: input.observedTopUpdatedAt,
      observedIdsAtTopUpdatedAt: input.observedIdsAtTopUpdatedAt,
    };
  }
  if (
    input.lastPersistedTopUpdatedAt !== null &&
    oldestUnacked <= input.lastPersistedTopUpdatedAt
  ) {
    return null;
  }
  return {
    observedTopUpdatedAt: oldestUnacked,
    observedIdsAtTopUpdatedAt: EMPTY_TIED_TOP_IDS,
  };
}

export type SessionCursorBoundary = {
  sourceKey: string;
  value: string;
};

export function resolveOldestOwedUpdatedAt(
  input: Pick<CursorPrefixInput, "unackedIds" | "queuedUpdatedAtById">
): string | null {
  return scanOldestUnacked(input) ?? null;
}

function scanOldestUnacked(
  input: Pick<CursorPrefixInput, "unackedIds" | "queuedUpdatedAtById">
): string | null | undefined {
  let oldestUnacked: string | null = null;
  for (const id of input.unackedIds) {
    const updatedAt = input.queuedUpdatedAtById.get(id);
    if (updatedAt === undefined) {
      return;
    }
    if (oldestUnacked === null || updatedAt < oldestUnacked) {
      oldestUnacked = updatedAt;
    }
  }
  return oldestUnacked;
}
