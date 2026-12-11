import { AgentComponentInvocationAttributionStatus } from "@repo/api/src/types/agent-component-invocation";
import { Prisma } from "@repo/database";
import { describe, expect, it } from "vitest";
import { buildItem } from "@/__tests__/support/agent-sessions/service/component-invocations.test-db";
import {
  type ActivationRow,
  type ActiveInvocationRow,
  definitionContentDigest,
  type PersistedInvocation,
  persistedInvocation,
  planActiveRowDelta,
} from "./component-invocation-activation";
import { persistedAnchor } from "./component-invocation-helpers";
import { stagedInvocationRow } from "./component-invocation-wire-row";

function incoming(
  overrides: Parameters<typeof buildItem>[0] = {}
): PersistedInvocation {
  const row = stagedInvocationRow("staged-1", buildItem(overrides));
  return persistedInvocation(row, {
    id: row.id,
    agentComponentId: null,
    attributionStatus: AgentComponentInvocationAttributionStatus.Unresolved,
    definitionHash: row.definitionHash,
    normalizerContractVersion: row.normalizerContractVersion,
    definitionVersionId: null,
    sourceOccurrenceId: null,
  });
}

function stored(columns: PersistedInvocation, id: string): ActiveInvocationRow {
  const { definitionContent, ...rest } = columns;
  const anchor = JSON.parse(
    JSON.stringify(
      Object.fromEntries(
        Object.entries(persistedAnchor(columns.anchor)).reverse()
      )
    )
  );
  return {
    ...rest,
    id,
    partId: "part-1",
    definitionContentDigest: new Uint8Array(
      definitionContentDigest(definitionContent)
    ),
    durationMs: columns.durationMs ?? null,
    invokedAt:
      columns.invokedAt === null ? null : new Date(columns.invokedAt.getTime()),
    estimatedCost:
      columns.estimatedCost === null
        ? null
        : new Prisma.Decimal(Number(columns.estimatedCost).toFixed(6)),
    anchor,
  };
}

function next(columns: PersistedInvocation, partIndex = 0): ActivationRow {
  return { partIndex, columns };
}

describe("ISS-12781 planActiveRowDelta", () => {
  it("leaves a row whose stored columns all match untouched", () => {
    const columns = incoming({
      externalInvocationId: "a",
      definitionContent: "# Code review\n\nReview the diff.",
      estimatedCost: 0.123_456,
      inputTokens: 1200,
      model: "claude-opus",
      anchor: { kind: "event", eventId: "event-a" },
    });

    const delta = planActiveRowDelta(
      [stored(columns, "row-a")],
      [next(columns)]
    );

    expect(delta).toEqual({
      deleteIds: [],
      resequence: [],
      inserts: [],
      delta: {
        activeRows: 1,
        unchanged: 1,
        resequenced: 0,
        rewritten: 0,
        inserted: 0,
        deleted: 0,
      },
    });
  });

  it.each([
    ["rawName", { rawName: "renamed" }],
    ["invokedAt", { invokedAt: "2026-07-22T11:59:00.001Z" }],
    ["estimatedCost", { estimatedCost: 0.123_457 }],
    ["anchor", { anchor: { kind: "event", eventId: "event-b" } }],
    ["definitionContent", { definitionContent: "# Review B" }],
    ["definitionContent to NULL", { definitionContent: undefined }],
  ] as const)("rewrites a row whose %s changed", (_column, change) => {
    const base = {
      externalInvocationId: "a",
      definitionContent: "# Review A",
      estimatedCost: 0.123_456,
    };
    const before = incoming(base);
    const after = incoming({ ...base, ...change });
    const update = next(after);

    const delta = planActiveRowDelta([stored(before, "row-a")], [update]);

    expect(delta).toEqual({
      deleteIds: ["row-a"],
      resequence: [],
      inserts: [update],
      delta: {
        activeRows: 1,
        unchanged: 0,
        resequenced: 0,
        rewritten: 1,
        inserted: 0,
        deleted: 0,
      },
    });
  });

  it("moves a row whose only change is its sequence instead of rewriting it", () => {
    const base = {
      externalInvocationId: "a",
      definitionContent: "# Review A",
      estimatedCost: 0.123_456,
      sequence: 4,
    };
    const before = incoming(base);
    const after = incoming({ ...base, sequence: 5 });

    const delta = planActiveRowDelta([stored(before, "row-a")], [next(after)]);

    expect(delta).toEqual({
      deleteIds: [],
      resequence: [{ id: "row-a", sequence: 5 }],
      inserts: [],
      delta: {
        activeRows: 1,
        unchanged: 0,
        resequenced: 1,
        rewritten: 0,
        inserted: 0,
        deleted: 0,
      },
    });
  });

  it("rewrites a row whose sequence moved along with another column", () => {
    const before = incoming({ externalInvocationId: "a", sequence: 4 });
    const after = incoming({
      externalInvocationId: "a",
      sequence: 5,
      rawName: "renamed",
    });
    const update = next(after);

    const delta = planActiveRowDelta([stored(before, "row-a")], [update]);

    expect(delta.deleteIds).toEqual(["row-a"]);
    expect(delta.resequence).toEqual([]);
    expect(delta.inserts).toEqual([update]);
    expect(delta.delta.rewritten).toBe(1);
  });

  it("moves every row after an invocation that lands early in the order", () => {
    const ids = ["a", "b", "c", "d"];
    const before = ids.map((id, sequence) =>
      incoming({ externalInvocationId: id, sequence })
    );
    const landed = next(incoming({ externalInvocationId: "new", sequence: 1 }));
    const after = [
      next(before[0] as PersistedInvocation),
      landed,
      ...before
        .slice(1)
        .map((row) => next({ ...row, sequence: row.sequence + 1 })),
    ];

    const plan = planActiveRowDelta(
      before.map((row, index) => stored(row, `row-${ids[index]}`)),
      after
    );

    expect(plan.deleteIds).toEqual([]);
    expect(plan.inserts).toEqual([landed]);
    expect(plan.resequence).toEqual([
      { id: "row-b", sequence: 2 },
      { id: "row-c", sequence: 3 },
      { id: "row-d", sequence: 4 },
    ]);
    expect(plan.delta).toEqual({
      activeRows: 4,
      unchanged: 1,
      resequenced: 3,
      rewritten: 0,
      inserted: 1,
      deleted: 0,
    });
  });

  it("rewrites a row whose resolution changed even when its wire item did not", () => {
    const before = incoming({ externalInvocationId: "a" });
    const after = { ...before, agentComponentId: "component-1" };

    const delta = planActiveRowDelta([stored(before, "row-a")], [next(after)]);

    expect(delta.deleteIds).toEqual(["row-a"]);
  });

  it("tells an empty definition body from no body", () => {
    const none = incoming({ externalInvocationId: "a" });
    const empty = { ...none, definitionContent: "" };

    expect(
      planActiveRowDelta([stored(none, "row-a")], [next(empty)]).deleteIds
    ).toEqual(["row-a"]);
    expect(
      planActiveRowDelta([stored(empty, "row-a")], [next(none)]).deleteIds
    ).toEqual(["row-a"]);
  });

  it("inserts a new row and deletes one the generation no longer holds", () => {
    const kept = incoming({ externalInvocationId: "a" });
    const added = next(incoming({ externalInvocationId: "b", sequence: 1 }), 1);

    const delta = planActiveRowDelta(
      [
        stored(kept, "row-a"),
        stored(incoming({ externalInvocationId: "gone" }), "row-gone"),
      ],
      [next(kept), added]
    );

    expect(delta).toEqual({
      deleteIds: ["row-gone"],
      resequence: [],
      inserts: [added],
      delta: {
        activeRows: 2,
        unchanged: 1,
        resequenced: 0,
        rewritten: 0,
        inserted: 1,
        deleted: 1,
      },
    });
  });

  it("counts each kind of change separately", () => {
    const columns = (id: string, sequence: number) =>
      incoming({ externalInvocationId: id, sequence });
    const kept = ["a", "b"].map((id, sequence) => columns(id, sequence));
    const changed = columns("c", 2);
    const gone = ["d", "h", "i"].map((id, index) => columns(id, 3 + index));
    const added = ["e", "f", "g", "j"].map((id, index) =>
      next(columns(id, 3 + index))
    );

    const plan = planActiveRowDelta(
      [...kept, changed, ...gone].map((row, index) =>
        stored(row, `row-${index}`)
      ),
      [
        ...kept.map((row) => next(row)),
        next({ ...changed, rawName: "new" }),
      ].concat(added)
    );

    expect(plan.delta).toEqual({
      activeRows: 6,
      unchanged: 2,
      resequenced: 0,
      rewritten: 1,
      inserted: 4,
      deleted: 3,
    });
  });

  it("refuses a generation that carries one id twice instead of keeping either", () => {
    const row = incoming({ externalInvocationId: "a" });

    expect(() => planActiveRowDelta([], [next(row), next(row)])).toThrow(
      "Duplicate invocation id"
    );
  });
});
