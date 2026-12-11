import { describe, expect, it } from "vitest";
import {
  buildLastSyncTargetsQuery,
  LAST_SYNC_TARGET_PAGE_SIZE,
} from "./last-sync-targets";

type OrderDirection = "asc" | "desc";
type OrderTerm = Record<
  string,
  | OrderDirection
  | { sort: OrderDirection; nulls?: "first" | "last" }
  | undefined
>;

type FakeTargetRow = {
  id: string;
  isOnline: boolean;
  lastSeenAt: Date;
  lastAgentSessionSyncAt: Date | null;
  lastAgentSessionSyncAttemptAt: Date | null;
};

const CORPUS = LAST_SYNC_TARGET_PAGE_SIZE * 2;

const TIED_AT = new Date("2026-06-26T00:00:00.000Z");

const SCOPE = {
  organizationId: "org-1",
  filters: {},
} as const;

function comparableValue(value: unknown): number | string | boolean {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }
  return String(value);
}

function compareOneTerm(
  leftRaw: unknown,
  rightRaw: unknown,
  direction: OrderDirection,
  nulls: "first" | "last" | undefined
): number {
  const leftIsNull = leftRaw == null;
  const rightIsNull = rightRaw == null;
  if (leftIsNull || rightIsNull) {
    if (leftIsNull && rightIsNull) {
      return 0;
    }
    const nullsLast = nulls ? nulls === "last" : direction === "asc";
    const nullLeadsResult = leftIsNull ? -1 : 1;
    return nullsLast ? -nullLeadsResult : nullLeadsResult;
  }
  const leftValue = comparableValue(leftRaw);
  const rightValue = comparableValue(rightRaw);
  if (leftValue < rightValue) {
    return direction === "asc" ? -1 : 1;
  }
  if (leftValue > rightValue) {
    return direction === "asc" ? 1 : -1;
  }
  return 0;
}

function compareByTerms(
  left: FakeTargetRow,
  right: FakeTargetRow,
  terms: readonly OrderTerm[]
): number {
  for (const term of terms) {
    const entry = Object.entries(term)[0];
    if (!entry) {
      continue;
    }
    const [key, rawDirection] = entry;
    const isObjectTerm = typeof rawDirection === "object";
    const direction = isObjectTerm ? rawDirection?.sort : rawDirection;
    if (!direction) {
      continue;
    }
    const compared = compareOneTerm(
      left[key as keyof FakeTargetRow],
      right[key as keyof FakeTargetRow],
      direction,
      isObjectTerm ? rawDirection?.nulls : undefined
    );
    if (compared !== 0) {
      return compared;
    }
  }
  return 0;
}

function buildTiedCorpus(): FakeTargetRow[] {
  const rows: FakeTargetRow[] = [];
  for (let index = 0; index < CORPUS; index++) {
    rows.push({
      id: `target-${String(index).padStart(3, "0")}`,
      isOnline: true,
      lastSeenAt: TIED_AT,
      lastAgentSessionSyncAt: TIED_AT,
      lastAgentSessionSyncAttemptAt: TIED_AT,
    });
  }
  return rows;
}

function createHostileOrderedFindMany(rows: readonly FakeTargetRow[]) {
  let call = 0;
  return (args: { orderBy: OrderTerm[]; take: number; skip?: number }) => {
    call += 1;
    const preSorted = call % 2 === 0 ? [...rows].reverse() : [...rows];
    const sorted = [...preSorted].sort((left, right) =>
      compareByTerms(left, right, args.orderBy ?? [])
    );
    return sorted.slice(args.skip ?? 0, (args.skip ?? 0) + args.take);
  };
}

describe("ISS-10165 — lastSyncTargets ordering is total", () => {
  it("serves each tied target exactly once across a page boundary", () => {
    const rows = buildTiedCorpus();
    const findMany = createHostileOrderedFindMany(rows);
    const query = buildLastSyncTargetsQuery(SCOPE);

    const firstPage = findMany({
      orderBy: query.orderBy,
      take: query.take,
    });
    const secondPage = findMany({
      orderBy: query.orderBy,
      take: query.take,
      skip: query.take,
    });

    const servedIds = [...firstPage, ...secondPage].map((row) => row.id);
    expect([...servedIds].sort()).toEqual([...new Set(servedIds)].sort());
    expect([...servedIds].sort()).toEqual(rows.map((row) => row.id).sort());
  });

  it("ends the ordering on a key that is unique per row", () => {
    const query = buildLastSyncTargetsQuery(SCOPE);
    const terminal = query.orderBy.at(-1);
    expect(terminal).toEqual({ id: "asc" });
  });
});

describe("ISS-10851 — a never-synced target sorts last, not first", () => {
  it("ranks the one stamped target ahead of the never-synced majority", () => {
    const stamped: FakeTargetRow = {
      id: "target-zzz",
      isOnline: true,
      lastSeenAt: TIED_AT,
      lastAgentSessionSyncAt: TIED_AT,
      lastAgentSessionSyncAttemptAt: TIED_AT,
    };
    const neverSynced: FakeTargetRow[] = [0, 1, 2, 3, 4, 5].map((index) => ({
      id: `target-${index}`,
      isOnline: true,
      lastSeenAt: TIED_AT,
      lastAgentSessionSyncAt: null,
      lastAgentSessionSyncAttemptAt: null,
    }));
    const findMany = createHostileOrderedFindMany([...neverSynced, stamped]);
    const query = buildLastSyncTargetsQuery(SCOPE);

    const page = findMany({ orderBy: query.orderBy, take: query.take });

    expect(page[0]?.id).toBe(stamped.id);
    expect(page.map((row) => row.id).slice(1)).toEqual(
      neverSynced.map((row) => row.id)
    );
  });

  it("places a target with an attempt but no accepted sync above one with neither", () => {
    const attemptedOnly: FakeTargetRow = {
      id: "target-b",
      isOnline: true,
      lastSeenAt: TIED_AT,
      lastAgentSessionSyncAt: null,
      lastAgentSessionSyncAttemptAt: TIED_AT,
    };
    const neither: FakeTargetRow = {
      id: "target-a",
      isOnline: true,
      lastSeenAt: TIED_AT,
      lastAgentSessionSyncAt: null,
      lastAgentSessionSyncAttemptAt: null,
    };
    const findMany = createHostileOrderedFindMany([neither, attemptedOnly]);
    const query = buildLastSyncTargetsQuery(SCOPE);

    const page = findMany({ orderBy: query.orderBy, take: query.take });

    expect(page.map((row) => row.id)).toEqual([attemptedOnly.id, neither.id]);
  });
});
