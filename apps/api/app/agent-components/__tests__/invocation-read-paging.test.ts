import {
  AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS,
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationAttributionStatus,
  AgentComponentInvocationEvidenceClass,
  AgentComponentInvocationKind,
  AgentComponentInvocationRelationship,
} from "@repo/api/src/types/agent-component-invocation";
import { describe, expect, it, vi } from "vitest";
import { loadAgentComponentInvocationReadPage } from "../service/invocation-read";

const ORGANIZATION_ID = "org-1";
const KIND = "tool";
const KEY = "my-tool";

const POPULATION = AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS * 2 + 37;
const NULL_TAIL = 40;
const TIE_WIDTH = 3;
const BASE_MS = Date.parse("2026-01-10T12:00:00.000Z");

type FakeRow = ReturnType<typeof buildRow>;

type PrismaPredicate = Record<string, unknown>;

type FindManyArgs = {
  where?: PrismaPredicate;
  take?: number;
};

function uuid(prefix: string, index: number): string {
  return `${prefix}-0000-4000-8000-${String(index).padStart(12, "0")}`;
}

function buildRow(index: number) {
  const isNullTail = index >= POPULATION - NULL_TAIL;
  const tieGroup = Math.floor(index / TIE_WIDTH);
  return {
    invokedAt: isNullTail ? null : new Date(BASE_MS - tieGroup * 1000),
    generationId: uuid("aaaaaaaa", tieGroup),
    sequence: Math.floor((index % TIE_WIDTH) / 2),
    externalInvocationId: `ext-invocation-${String(index).padStart(5, "0")}`,
    id: uuid("bbbbbbbb", index),
    sourceSessionId: "source-session-1",
    childSessionId: null,
    parentExternalInvocationId: null,
    externalAgentId: null,
    componentKind: AgentComponentInvocationKind.Tool,
    componentKey: KEY,
    rawName: null,
    normalizedName: null,
    relationship: AgentComponentInvocationRelationship.Direct,
    anchor: { kind: AgentComponentInvocationAnchorKind.Session },
    providerInvocationId: null,
    attributionStatus: AgentComponentInvocationAttributionStatus.Matched,
    evidenceClass: AgentComponentInvocationEvidenceClass.None,
    definitionHash: null,
    normalizerContractVersion: null,
    definitionVersionId: null,
    sourceOccurrenceId: null,
    sourcePath: null,
    sourceModifiedAt: null,
    capturedAt: null,
    repositoryFullName: null,
    repositoryCommit: null,
    packId: null,
    branchName: null,
    generation: {
      agentSessionId: "session-1",
      session: { externalSessionId: "ext-session-1" },
    },
  };
}

function comparable(value: unknown): number | string | null {
  if (value instanceof Date) {
    return value.getTime();
  }
  if (typeof value === "number" || typeof value === "string") {
    return value;
  }
  return null;
}

function matchesLeaf(actual: unknown, expected: unknown): boolean {
  if (expected === null) {
    return actual === null;
  }
  if (typeof expected !== "object") {
    return comparable(actual) === comparable(expected);
  }
  if (expected instanceof Date) {
    return comparable(actual) === expected.getTime();
  }
  const left = comparable(actual);
  if (left === null) {
    return false;
  }
  const operators = expected as { gt?: unknown; lt?: unknown };
  if ("gt" in operators) {
    const right = comparable(operators.gt);
    return right !== null && left > right;
  }
  const right = comparable(operators.lt);
  return right !== null && left < right;
}

const KEYSET_FIELDS = new Set([
  "invokedAt",
  "generationId",
  "sequence",
  "externalInvocationId",
]);

function matchesPredicate(row: FakeRow, predicate: PrismaPredicate): boolean {
  return Object.entries(predicate).every(([key, expected]) => {
    if (key === "AND") {
      return (expected as PrismaPredicate[]).every((clause) =>
        matchesPredicate(row, clause)
      );
    }
    if (key === "OR") {
      return (expected as PrismaPredicate[]).some((clause) =>
        matchesPredicate(row, clause)
      );
    }
    if (!KEYSET_FIELDS.has(key)) {
      return true;
    }
    return matchesLeaf((row as Record<string, unknown>)[key], expected);
  });
}

function fakeDelegate(rows: readonly FakeRow[]) {
  return vi.fn((args: FindManyArgs) => {
    const matched = rows.filter((row) =>
      args.where ? matchesPredicate(row, args.where) : true
    );
    return Promise.resolve(matched.slice(0, args.take ?? matched.length));
  });
}

function readerFor(rows: readonly FakeRow[]) {
  const findMany = fakeDelegate(rows);
  const groupBy = vi.fn((_args: { where?: PrismaPredicate }) =>
    Promise.resolve([
      {
        attributionStatus: AgentComponentInvocationAttributionStatus.Matched,
        _count: { _all: rows.length },
      },
    ])
  );
  const db = {
    agentComponentInvocation: { findMany, groupBy },
    sourceOccurrence: { findMany: vi.fn(() => Promise.resolve([])) },
  };
  return {
    findMany,
    groupBy,
    read: (cursor?: string | null) =>
      loadAgentComponentInvocationReadPage(
        db as unknown as Parameters<
          typeof loadAgentComponentInvocationReadPage
        >[0],
        {
          organizationId: ORGANIZATION_ID,
          kind: KIND,
          key: KEY,
          inventoryIds: [],
          ...(cursor === undefined ? {} : { cursor }),
        }
      ),
  };
}

function population(): FakeRow[] {
  return Array.from({ length: POPULATION }, (_, index) => buildRow(index));
}

async function walkToExhaustion(reader: ReturnType<typeof readerFor>) {
  const seen: string[] = [];
  const totals: number[] = [];
  let cursor: string | null | undefined;
  let pages = 0;
  do {
    const page = await reader.read(cursor);
    pages += 1;
    seen.push(...page.items.map((item) => item.id));
    totals.push(page.total);
    cursor = page.nextCursor;
  } while (cursor && pages < 10);
  return { seen, totals, pages };
}

describe("loadAgentComponentInvocationReadPage keyset continuation", () => {
  it("walks past the cap to exhaustion and yields every row exactly once", async () => {
    const rows = population();
    const reader = readerFor(rows);

    const { seen, totals, pages } = await walkToExhaustion(reader);

    expect(seen).toHaveLength(POPULATION);
    expect(new Set(seen).size).toBe(POPULATION);
    expect(seen).toEqual(rows.map((row) => row.id));
    expect(totals).toEqual([POPULATION, POPULATION, POPULATION]);
    expect(pages).toBe(3);
  });

  it("crosses the timestamped/untimestamped boundary without losing the null tail", async () => {
    const rows = population();
    const reader = readerFor(rows);

    const { seen } = await walkToExhaustion(reader);

    const nullTailIds = rows.slice(-NULL_TAIL).map((row) => row.id);
    expect(rows.at(-1)?.invokedAt).toBeNull();
    expect(seen.slice(-NULL_TAIL)).toEqual(nullTailIds);
  });

  it("resumes past a cursor row that left the result set between pages", async () => {
    const rows = population();
    const first = await readerFor(rows).read();
    const anchorId = first.items.at(-1)?.id;

    const survivors = rows.filter((row) => row.id !== anchorId);
    const second = await readerFor(survivors).read(first.nextCursor);

    expect(second.items[0].id).toBe(
      rows[AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS].id
    );
    expect(second.items.map((item) => item.id)).not.toContain(anchorId);
  });

  it("reports the second page's rows as ones the first page did not carry", async () => {
    const reader = readerFor(population());

    const first = await reader.read();
    expect(first.items).toHaveLength(AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS);
    expect(first.hasMore).toBe(true);
    expect(first.nextCursor).toEqual(expect.any(String));

    const second = await reader.read(first.nextCursor);
    const firstIds = new Set(first.items.map((item) => item.id));
    expect(second.items.length).toBeGreaterThan(0);
    expect(second.items.filter((item) => firstIds.has(item.id))).toHaveLength(
      0
    );
  });

  it("closes the walk on the final page instead of reporting a page that is not there", async () => {
    const reader = readerFor(population());

    let page = await reader.read();
    page = await reader.read(page.nextCursor);
    const last = await reader.read(page.nextCursor);

    expect(last.items).toHaveLength(
      POPULATION - AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS * 2
    );
    expect(last.total).toBe(POPULATION);
    expect(last.hasMore).toBe(false);
    expect(last.nextCursor).toBeUndefined();
  });

  it("offers no continuation when the whole population fits on one page", async () => {
    const reader = readerFor([buildRow(0), buildRow(1), buildRow(2)]);

    const page = await reader.read();

    expect(page.items).toHaveLength(3);
    expect(page.hasMore).toBe(false);
    expect(page.nextCursor).toBeUndefined();
  });

  it("bounds the read at one page rather than fetching the overfetch row into the page", async () => {
    const reader = readerFor(population());

    const page = await reader.read();

    expect(reader.findMany.mock.calls[0][0].take).toBe(
      AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS + 1
    );
    expect(page.items).toHaveLength(AGENT_COMPONENT_INVOCATION_READ_MAX_ROWS);
  });

  it("narrows only the page read, leaving the population counts uncursored", async () => {
    const reader = readerFor(population());

    const first = await reader.read();
    await reader.read(first.nextCursor);

    const [firstGroupBy, secondGroupBy] = reader.groupBy.mock.calls;
    expect(secondGroupBy[0]).toEqual(firstGroupBy[0]);
    expect(reader.findMany.mock.calls[1][0].where).not.toEqual(
      reader.findMany.mock.calls[0][0].where
    );
  });

  it("refuses a malformed cursor instead of silently restarting at the head", async () => {
    const reader = readerFor(population());

    await expect(reader.read("not-a-cursor")).rejects.toThrow(
      "Invalid invocation read cursor"
    );
    await expect(
      reader.read(
        Buffer.from(
          JSON.stringify({ t: null, g: "not-a-uuid", s: 0, e: "x" })
        ).toString("base64url")
      )
    ).rejects.toThrow("Invalid invocation read cursor");
    expect(reader.findMany).not.toHaveBeenCalled();
  });

  it("refuses an EMPTY cursor rather than treating it as no cursor", async () => {
    const reader = readerFor(population());

    await expect(reader.read("")).rejects.toThrow(
      "Invalid invocation read cursor"
    );
    expect(reader.findMany).not.toHaveBeenCalled();
  });

  it("still treats an ABSENT cursor as a request for the head", async () => {
    const reader = readerFor(population());

    const page = await reader.read(undefined);

    expect(page.items.length).toBeGreaterThan(0);
    expect(reader.findMany).toHaveBeenCalled();
  });

  it("refuses a sequence outside the int4 column range", async () => {
    const reader = readerFor(population());

    for (const sequence of [3_000_000_000, -3_000_000_000]) {
      await expect(
        reader.read(
          Buffer.from(
            JSON.stringify({
              t: null,
              g: "00000000-0000-4000-8000-000000000000",
              s: sequence,
              e: "x",
            })
          ).toString("base64url")
        )
      ).rejects.toThrow("Invalid invocation read cursor");
    }
    expect(reader.findMany).not.toHaveBeenCalled();
  });
});
