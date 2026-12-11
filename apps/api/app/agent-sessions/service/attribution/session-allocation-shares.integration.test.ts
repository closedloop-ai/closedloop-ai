import { UsageAssociationMethod } from "@repo/api/src/types/attribution-evidence";
import {
  ReconciliationFailureKind,
  type UsageObservation,
  UsageOperationClass,
} from "@repo/lib/allocation/allocation-contract";
import { describe, expect, it } from "vitest";
import { allocateFixture } from "@/__tests__/support/agent-sessions/attribution/allocation-fixture.test-db";
import { runAllocationSql } from "@/__tests__/support/agent-sessions/attribution/allocation-payload.test-db";

const PLAN = "artifact:plan";
const BRANCH = "artifact:branch";

function unit(
  sourceKey: string,
  tokens: number,
  extra: Partial<UsageObservation> = {}
) {
  return {
    sourceKey,
    agentId: null,
    priceKey: "claude-opus-4",
    category: "input",
    tokens,
    atMs: 0,
    requestKeys: [],
    ...extra,
  };
}

function proof(sourceKey: string, recipientKey: string, tokens: number) {
  return {
    sourceKey,
    recipientKey,
    tokens,
    method: UsageAssociationMethod.RequestReceipt,
  };
}

function run(
  units: ReturnType<typeof unit>[],
  recipients: string[],
  operations: {
    recipientKey: string;
    requestKey: string;
  }[] = []
) {
  return runAllocationSql({
    units,
    segments: [],
    operations: operations.map((operation) => ({
      ...operation,
      operationClass: UsageOperationClass.Plan,
      agentId: null,
      atMs: null,
    })),
    workItemRecipients: new Map(),
    recipients,
    pricing: null,
  });
}

describe("allocation shares", () => {
  it("gives 125k and 375k of a 500k session proven 100k and 300k (AC-017)", async () => {
    const { allocation } = await allocateFixture({
      units: [
        unit("plan", 100_000),
        unit("impl", 300_000),
        unit("rest", 100_000),
      ],
      proofs: [proof("plan", PLAN, 100_000), proof("impl", BRANCH, 300_000)],
      recipients: [PLAN, BRANCH],
      priced: false,
    });

    expect(allocation.recipients).toEqual([
      { recipientKey: BRANCH, provenTokens: 300_000, estimatedTokens: 75_000 },
      { recipientKey: PLAN, provenTokens: 100_000, estimatedTokens: 25_000 },
    ]);
  });

  it("splits a model with no proven tokens by the session-level weights", async () => {
    const { allocation } = await allocateFixture({
      units: [
        unit("opus-plan", 100_000),
        unit("opus-impl", 300_000),
        unit("haiku", 40_000, { priceKey: "claude-haiku-4" }),
      ],
      proofs: [
        proof("opus-plan", PLAN, 100_000),
        proof("opus-impl", BRANCH, 300_000),
      ],
      recipients: [PLAN, BRANCH],
      priced: false,
    });

    expect(
      allocation.buckets.find((b) => b.priceKey === "claude-haiku-4")?.shares
    ).toEqual([
      { recipientKey: BRANCH, provenTokens: 0, estimatedTokens: 30_000 },
      { recipientKey: PLAN, provenTokens: 0, estimatedTokens: 10_000 },
    ]);
  });

  it("splits the remainder equally when nothing is proven", async () => {
    const { allocation } = await allocateFixture({
      units: [unit("a", 7)],
      proofs: [],
      recipients: [PLAN, BRANCH],
      priced: false,
    });

    expect(allocation.recipients).toEqual([
      { recipientKey: BRANCH, provenTokens: 0, estimatedTokens: 4 },
      { recipientKey: PLAN, provenTokens: 0, estimatedTokens: 3 },
    ]);
  });

  it("keeps usage as session-level unattributed when there is no recipient", async () => {
    const { allocation } = await allocateFixture({
      units: [unit("a", 9), unit("b", 3, { category: "output" })],
      proofs: [],
      recipients: [],
      priced: false,
    });

    expect(allocation).toMatchObject({
      totalTokens: 12,
      unattributedTokens: 12,
      recipients: [],
    });
  });

  it("gives a zero-proven recipient nothing while another is proven", async () => {
    const { allocation } = await allocateFixture({
      units: [unit("proven", 10), unit("rest", 1001)],
      proofs: [proof("proven", PLAN, 10)],
      recipients: [PLAN, BRANCH],
      priced: false,
    });

    expect(allocation.recipients).toEqual([
      { recipientKey: BRANCH, provenTokens: 0, estimatedTokens: 0 },
      { recipientKey: PLAN, provenTokens: 10, estimatedTokens: 1001 },
    ]);
  });

  it("breaks a residual tie by byte order, not the database locale", async () => {
    const { allocation } = await allocateFixture({
      units: [unit("proven-B", 1), unit("proven-a", 1), unit("rest", 1)],
      proofs: [proof("proven-B", "B", 1), proof("proven-a", "a", 1)],
      recipients: ["a", "B"],
      priced: false,
    });

    expect(
      allocation.recipients.map((r) => [r.recipientKey, r.estimatedTokens])
    ).toEqual([
      ["B", 1],
      ["a", 0],
    ]);
  });
});

describe("allocation failures", () => {
  it("fails on a duplicate source event instead of counting it twice (ISS-12487)", async () => {
    const result = await run(
      [unit("msg_01:usage", 500), unit("msg_01:usage", 500)],
      [PLAN]
    );

    expect(result).toEqual({
      ok: false,
      error: {
        kind: ReconciliationFailureKind.DuplicateSource,
        sourceKey: "msg_01:usage",
        priceKey: "claude-opus-4",
        category: "input",
      },
    });
  });

  it.each([
    ["negative", -1],
    ["fractional", 1.5],
    ["past the safe-integer range", 2 ** 53],
    ["non-finite", Number.POSITIVE_INFINITY],
  ])("fails on a %s token count", async (_label, tokens) => {
    const result = await run([unit("a", tokens)], [PLAN]);

    expect(!result.ok && result.error.kind).toBe(
      ReconciliationFailureKind.InvalidTokens
    );
  });

  it("fails on an operation naming an unknown recipient, or a repeated recipient", async () => {
    const unknownRecipient = await run(
      [unit("a", 10, { requestKeys: ["r"] })],
      [PLAN],
      [{ recipientKey: BRANCH, requestKey: "r" }]
    );
    const repeated = await run([unit("a", 10)], [PLAN, PLAN]);

    expect(
      [unknownRecipient, repeated].map((r) => !r.ok && r.error.kind)
    ).toEqual([
      ReconciliationFailureKind.UnknownRecipient,
      ReconciliationFailureKind.DuplicateRecipient,
    ]);
  });
});

describe("allocation pricing", () => {
  const event = (cost: string | null, priceKey = "claude-opus-4") => ({
    priceKey,
    cost,
  });
  const planWrites = (requestKey: string, recipientKey: string) => ({
    recipientKey,
    requestKey,
    operationClass: UsageOperationClass.Plan,
    agentId: null,
    atMs: null,
  });

  it("gives a proven event's stored cost to its recipient, whatever its token category", async () => {
    const result = await runAllocationSql({
      units: [
        unit("in", 100, { requestKeys: ["r-in"] }),
        unit("out", 100, { category: "output", requestKeys: ["r-out"] }),
      ],
      segments: [],
      operations: [planWrites("r-in", PLAN), planWrites("r-out", BRANCH)],
      workItemRecipients: new Map(),
      recipients: [PLAN, BRANCH],
      pricing: { events: [event("0.001500"), event("0.007500")] },
    });

    expect(result.ok && result.value.priced?.recipients).toEqual([
      { recipientKey: BRANCH, provenMicros: 7500, estimatedMicros: 0 },
      { recipientKey: PLAN, provenMicros: 1500, estimatedMicros: 0 },
    ]);
  });

  it("splits the cost of unproven events by the recipients' estimated tokens, by the residual rule", async () => {
    const result = await runAllocationSql({
      units: [unit("a", 300)],
      segments: [],
      operations: [],
      workItemRecipients: new Map(),
      recipients: ["a", "b", "c"],
      pricing: { events: [event("0.0001")] },
    });

    expect(
      result.ok && result.value.priced?.recipients.map((r) => r.estimatedMicros)
    ).toEqual([34, 33, 33]);
  });

  it("gives a proven recipient its event's cost and the unproven cost by estimated tokens", async () => {
    const result = await runAllocationSql({
      units: [
        unit("proven", 100, { requestKeys: ["r"] }),
        unit("unproven", 300),
      ],
      segments: [],
      operations: [planWrites("r", PLAN)],
      workItemRecipients: new Map(),
      recipients: [PLAN, BRANCH],
      pricing: { events: [event("0.000600"), event("0.000400")] },
    });

    expect(result.ok && result.value.priced?.recipients).toEqual([
      { recipientKey: BRANCH, provenMicros: 0, estimatedMicros: 0 },
      { recipientKey: PLAN, provenMicros: 600, estimatedMicros: 400 },
    ]);
  });

  it("divides each model's unproven cost on its own, so no cost crosses models", async () => {
    const result = await runAllocationSql({
      units: [
        unit("pa", 3, { priceKey: "a", requestKeys: ["ra"] }),
        unit("pb", 1, { priceKey: "b", requestKeys: ["rb"] }),
        unit("ua", 100, { priceKey: "a" }),
        unit("ub", 300, { priceKey: "b" }),
      ],
      segments: [],
      operations: [planWrites("ra", PLAN), planWrites("rb", BRANCH)],
      workItemRecipients: new Map(),
      recipients: [PLAN, BRANCH],
      pricing: {
        events: [
          event("0.000003", "a"),
          event("0.000001", "b"),
          event("0.000100", "a"),
          event("0.000900", "b"),
        ],
      },
    });

    const priced = result.ok ? result.value.priced : null;
    const byModel = Object.fromEntries(
      (priced?.buckets ?? []).map((bucket) => [
        bucket.priceKey,
        bucket.shares.map((share) => [
          share.recipientKey,
          share.provenMicros,
          share.estimatedMicros,
        ]),
      ])
    );
    expect(byModel).toEqual({
      a: [
        [BRANCH, 0, 25],
        [PLAN, 3, 75],
      ],
      b: [
        [BRANCH, 1, 225],
        [PLAN, 0, 675],
      ],
    });
  });

  it("keeps the cost as unattributed when there is no recipient", async () => {
    const result = await runAllocationSql({
      units: [unit("a", 100)],
      segments: [],
      operations: [],
      workItemRecipients: new Map(),
      recipients: [],
      pricing: { events: [event("0.000250")] },
    });

    expect(result.ok && result.value.priced).toMatchObject({
      totalMicros: 250,
      unattributedMicros: 250,
      buckets: [{ priceKey: "claude-opus-4", unattributedMicros: 250 }],
    });
  });

  it("divides a zero-token event's cost over the session's shares instead of failing", async () => {
    const result = await runAllocationSql({
      units: [unit("proven", 100, { requestKeys: ["r"] })],
      segments: [],
      operations: [planWrites("r", PLAN)],
      workItemRecipients: new Map(),
      recipients: [PLAN, BRANCH],
      pricing: { events: [event("0.000600"), event("0.000400")] },
    });

    expect(result.ok && result.value.priced?.recipients).toEqual([
      { recipientKey: BRANCH, provenMicros: 0, estimatedMicros: 0 },
      { recipientKey: PLAN, provenMicros: 600, estimatedMicros: 400 },
    ]);
  });

  it("fails on a stored cost no usage can carry", async () => {
    const result = await runAllocationSql({
      units: [],
      segments: [],
      operations: [],
      workItemRecipients: new Map(),
      recipients: [PLAN],
      pricing: { events: [event("0.000005")] },
    });

    expect(!result.ok && result.error.kind).toBe(
      ReconciliationFailureKind.InvalidPrice
    );
  });
});

describe("allocation fixture inputs", () => {
  const fixture = (
    units: ReturnType<typeof unit>[],
    proofs: ReturnType<typeof proof>[]
  ) => allocateFixture({ units, proofs, recipients: [PLAN], priced: false });

  it("rejects a second proof for one source", async () => {
    await expect(
      fixture([unit("a", 5)], [proof("a", PLAN, 2), proof("a", PLAN, 3)])
    ).rejects.toThrow("two proofs for a");
  });

  it("rejects a proof that matches no unit", async () => {
    await expect(
      fixture([unit("a", 5)], [proof("b", PLAN, 1)])
    ).rejects.toThrow("matches no unit: b");
  });

  it("rejects a proof larger than its unit", async () => {
    await expect(
      fixture([unit("a", 5)], [proof("a", PLAN, 6)])
    ).rejects.toThrow("exceeds its unit: a");
  });
});
