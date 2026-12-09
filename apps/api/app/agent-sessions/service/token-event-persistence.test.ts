import type {
  SyncedAgentSession,
  SyncedAgentSessionTokenEvent,
} from "@repo/api/src/types/agent-session";
import {
  TokenCostBasis,
  TokenCostCompleteness,
  TokenCostCompletenessReason,
  TokenSourceIdentityAvailability,
  TokenSourceIdentityUnavailableReason,
} from "@repo/api/src/types/token-cost-provenance";
import { PARENT_AGENT_EXTERNAL_ID } from "@repo/api/src/types/token-event-agent-owner";
import { Prisma } from "@repo/database";
import { TOKEN_EVENT_MODEL_MAX_BYTES } from "@repo/database/token-event-model-bytes";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentSessionUpsertTx } from "./records";
import { SessionSyncMetric } from "./session-sync-metrics";
import { toTokenEventCostEvidence } from "./token-event-cost-evidence";
import { persistSessionTokenEvents } from "./token-event-persistence";

const metrics = vi.hoisted(() => ({ emitTelemetryMetric: vi.fn() }));
vi.mock("@repo/observability/telemetry/metrics", () => metrics);
const flag = vi.hoisted(() => ({ on: true }));
vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  isAttributionEvidenceReadOnForOrganization: vi.fn(() => flag.on),
}));

const ARTIFACT_ID = "019fa111-1111-7111-8111-111111111111";
const ORGANIZATION_ID = "019fa222-2222-7222-8222-222222222222";

describe("token-event persistence (ISS-4882)", () => {
  it("maps omitted cost to null and preserves explicit zero", () => {
    expect(toTokenEventCostEvidence(buildTokenEvent())).toEqual({
      estimatedCost: null,
      costCompleteness: null,
      costCompletenessReason: null,
      subscriptionEquivalentCost: null,
      apiEstimatedCost: null,
    });
    expect(
      toTokenEventCostEvidence(buildTokenEvent({ estimatedCostUsd: 0 }))
        .estimatedCost
    ).toBe(0);
  });

  it("maps unavailable evidence to null without fabricating a zero", () => {
    expect(
      toTokenEventCostEvidence(
        buildTokenEvent({
          costSummary: {
            completeness: TokenCostCompleteness.Unavailable,
            reason: TokenCostCompletenessReason.LegacyRecord,
          },
        })
      )
    ).toEqual({
      estimatedCost: null,
      costCompleteness: TokenCostCompleteness.Unavailable,
      costCompletenessReason: TokenCostCompletenessReason.LegacyRecord,
      subscriptionEquivalentCost: null,
      apiEstimatedCost: null,
    });
  });

  it("persists subscription-equivalent and API-estimated lanes additively", () => {
    expect(
      toTokenEventCostEvidence(
        buildTokenEvent({
          costSummary: {
            completeness: TokenCostCompleteness.Complete,
            subtotalUsd: 1.25,
            lanes: [
              {
                basis: TokenCostBasis.SubscriptionEquivalent,
                subtotalUsd: 0.75,
              },
              { basis: TokenCostBasis.ApiEstimated, subtotalUsd: 0.5 },
            ],
          },
        })
      )
    ).toEqual({
      estimatedCost: 1.25,
      costCompleteness: TokenCostCompleteness.Complete,
      costCompletenessReason: null,
      subscriptionEquivalentCost: 0.75,
      apiEstimatedCost: 0.5,
    });
  });

  it("quantizes additive lanes without breaking their persisted subtotal", () => {
    const evidence = toTokenEventCostEvidence(
      buildTokenEvent({
        costSummary: {
          completeness: TokenCostCompleteness.Complete,
          subtotalUsd: 0.000_000_8,
          lanes: [
            {
              basis: TokenCostBasis.SubscriptionEquivalent,
              subtotalUsd: 0.000_000_4,
            },
            {
              basis: TokenCostBasis.ApiEstimated,
              subtotalUsd: 0.000_000_4,
            },
          ],
        },
      })
    );

    expect(evidence.estimatedCost).toBe(0.000_001);
    expect(evidence.subscriptionEquivalentCost).toBe(0);
    expect(evidence.apiEstimatedCost).toBe(0.000_001);
    expect(
      (evidence.subscriptionEquivalentCost ?? 0) +
        (evidence.apiEstimatedCost ?? 0)
    ).toBe(evidence.estimatedCost);
  });

  it("writes validated provenance and nullable cost on first insert", async () => {
    const event = buildTokenEvent({
      sourceIdentity: {
        availability: TokenSourceIdentityAvailability.Unavailable,
        reason: TokenSourceIdentityUnavailableReason.LegacyRecord,
      },
    });
    const { tx, createMany, findMany, executeRawUnsafe } = buildTx([]);

    await persistSessionTokenEvents(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      buildSession([event]),
      false
    );

    expect(createMany).toHaveBeenCalledWith({
      data: [
        expect.objectContaining({
          agentSessionId: ARTIFACT_ID,
          externalEventId: event.externalEventId,
          estimatedCost: null,
          sourceIdentity: event.sourceIdentity,
        }),
      ],
      skipDuplicates: true,
    });
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          agentSessionId: ARTIFACT_ID,
          session: { artifact: { organizationId: ORGANIZATION_ID } },
        }),
      })
    );
    expect(executeRawUnsafe).not.toHaveBeenCalled();
  });

  it.each([
    { name: "inserts an event sent twice once", stored: false, inserts: [1] },
    {
      name: "inserts nothing for an exact replay of a stored event",
      stored: true,
      inserts: [],
    },
  ])(
    "$name, and updates only supplied fresh evidence",
    async ({ stored, inserts }) => {
      const event = buildTokenEvent({
        estimatedCostUsd: 1,
        sourceIdentity: {
          availability: TokenSourceIdentityAvailability.Available,
          scheme: "provider-record-v1",
          sourceRecordIds: ["record-1"],
        },
        costSummary: {
          completeness: TokenCostCompleteness.Partial,
          reason: TokenCostCompletenessReason.PricingIncomplete,
          subtotalUsd: 0.75,
          lanes: [
            {
              basis: TokenCostBasis.SubscriptionEquivalent,
              subtotalUsd: 0.75,
            },
          ],
        },
      });
      const { tx, createMany, executeRawUnsafe } = buildTx(
        stored ? [event] : []
      );

      await persistSessionTokenEvents(
        tx,
        ARTIFACT_ID,
        ORGANIZATION_ID,
        buildSession([event, event]),
        true
      );

      expect(createMany.mock.calls.map((call) => call[0].data.length)).toEqual(
        inserts
      );
      expect(executeRawUnsafe).toHaveBeenCalledTimes(2);
      for (const call of executeRawUnsafe.mock.calls) {
        expect(call.at(-1)).toBe(ORGANIZATION_ID);
        expect(String(call[0])).toContain("artifacts.organization_id");
      }
      const costCall = executeRawUnsafe.mock.calls[1] ?? [];
      expect(costCall).toContain(0.75);
      expect(costCall).toContain(TokenCostCompleteness.Partial);
      expect(costCall).toContain(TokenCostCompletenessReason.PricingIncomplete);
    }
  );

  it("does not clear stored provenance when a fresh legacy replay omits it", async () => {
    const event = buildTokenEvent({ estimatedCostUsd: 0.5 });
    const { tx, executeRawUnsafe } = buildTx([event]);

    await persistSessionTokenEvents(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      buildSession([event]),
      true
    );

    expect(executeRawUnsafe).toHaveBeenCalledTimes(1);
    expect(String(executeRawUnsafe.mock.calls[0]?.[0])).toContain(
      "CASE WHEN v.has_summary"
    );
    expect(String(executeRawUnsafe.mock.calls[0]?.[0])).toContain(
      "v.has_summary OR t.cost_completeness IS NULL"
    );
    expect(executeRawUnsafe.mock.calls[0]).toContain(false);
  });

  it("merges duplicate mutable evidence so later omission cannot erase it", async () => {
    const enriched = buildTokenEvent({
      sourceIdentity: {
        availability: TokenSourceIdentityAvailability.Available,
        scheme: "provider-record-v1",
        sourceRecordIds: ["record-1"],
      },
      costSummary: {
        completeness: TokenCostCompleteness.Complete,
        subtotalUsd: 0.5,
      },
    });
    const omitted = buildTokenEvent();
    const { tx, createMany, executeRawUnsafe } = buildTx([]);

    await persistSessionTokenEvents(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      buildSession([enriched, omitted]),
      true
    );

    expect(createMany.mock.calls[0]?.[0].data).toEqual([
      expect.objectContaining({
        sourceIdentity: enriched.sourceIdentity,
        estimatedCost: 0.5,
        costCompleteness: TokenCostCompleteness.Complete,
      }),
    ]);
    expect(executeRawUnsafe).toHaveBeenCalledTimes(2);
  });

  it("fails before writing when one payload reuses a transport id for different immutable content", async () => {
    const first = buildTokenEvent();
    const collision = buildTokenEvent({ inputTokens: first.inputTokens + 1 });
    const { tx, createMany } = buildTx([]);

    await expect(
      persistSessionTokenEvents(
        tx,
        ARTIFACT_ID,
        ORGANIZATION_ID,
        buildSession([first, collision]),
        false
      )
    ).rejects.toThrow("token_event_transport_identity_collision");
    expect(createMany).not.toHaveBeenCalled();
  });

  it("fails closed when a stored row under the transport id has different content", async () => {
    const event = buildTokenEvent();
    const { tx } = buildTx([buildTokenEvent({ outputTokens: 999 })]);

    await expect(
      persistSessionTokenEvents(
        tx,
        ARTIFACT_ID,
        ORGANIZATION_ID,
        buildSession([event]),
        false
      )
    ).rejects.toThrow("token_event_transport_identity_collision");
  });

  it("keeps equal content with different transport ids as distinct rows", async () => {
    const first = buildTokenEvent();
    const second = buildTokenEvent({ externalEventId: "transport-2" });
    const { tx, createMany } = buildTx([]);

    await persistSessionTokenEvents(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      buildSession([first, second]),
      false
    );

    expect(createMany.mock.calls[0]?.[0].data).toHaveLength(2);
  });

  it("counts the events it skips for a stored source identity (ISS-13933)", async () => {
    metrics.emitTelemetryMetric.mockClear();
    const sourceIdentity: SyncedAgentSessionTokenEvent["sourceIdentity"] = {
      availability: TokenSourceIdentityAvailability.Available,
      scheme: "provider-record-v1",
      sourceRecordIds: ["record-1"],
    };
    const { tx, createMany } = buildTx([]);

    await persistSessionTokenEvents(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      buildSession([
        buildTokenEvent({ sourceIdentity }),
        buildTokenEvent({ externalEventId: "transport-2", sourceIdentity }),
      ]),
      false
    );

    expect(createMany.mock.calls[0]?.[0].data).toHaveLength(1);
    expect(metrics.emitTelemetryMetric).toHaveBeenCalledWith({
      metric: SessionSyncMetric.TokenEventSourceDuplicateSkipped,
      level: "info",
      status: "info",
      organizationId: ORGANIZATION_ID,
      agentSessionId: ARTIFACT_ID,
      count: 1,
    });
  });

  it("leaves out and counts an event whose model is longer, in UTF-8 bytes, than the session/model index holds (ISS-13747)", async () => {
    metrics.emitTelemetryMetric.mockClear();
    const { tx, createMany } = buildTx([]);

    await persistSessionTokenEvents(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      buildSession([
        buildTokenEvent(),
        buildTokenEvent({
          externalEventId: "transport-2",
          model: "\u20ac".repeat(
            Math.ceil((TOKEN_EVENT_MODEL_MAX_BYTES + 1) / 3)
          ),
        }),
      ]),
      false
    );

    expect(
      createMany.mock.calls[0]?.[0].data.map(
        (row: { externalEventId: string }) => row.externalEventId
      )
    ).toEqual(["transport-1"]);
    expect(metrics.emitTelemetryMetric).toHaveBeenCalledWith({
      metric: SessionSyncMetric.TokenEventModelTooLongDropped,
      level: "warn",
      status: "warn",
      organizationId: ORGANIZATION_ID,
      agentSessionId: ARTIFACT_ID,
      count: 1,
    });
  });

  it("bounds insert and immutable verification queries", async () => {
    const events = Array.from({ length: 501 }, (_, index) =>
      buildTokenEvent({ externalEventId: `transport-${index}` })
    );
    const { tx, createMany, findMany } = buildTx([]);

    await persistSessionTokenEvents(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      buildSession(events),
      false
    );

    expect(createMany.mock.calls.map((call) => call[0].data.length)).toEqual([
      500, 1,
    ]);
    const byId = findMany.mock.calls.filter(
      (call) => call[0].where.externalEventId !== undefined
    );
    expect(byId.map((call) => call[0].where.externalEventId.in.length)).toEqual(
      [500, 1]
    );
    const byEventTime = findMany.mock.calls.filter(
      (call) => call[0].where.eventCreatedAt !== undefined
    );
    expect(byEventTime.map((call) => call[0].take)).toEqual([501, 501]);
  });
});

describe("token-event replay reads (ISS-13650)", () => {
  const first = buildTokenEvent();
  const second = buildTokenEvent({
    externalEventId: "transport-2",
    createdAt: "2026-08-02T12:00:01.000Z",
  });

  it("inserts nothing for a replay of stored events", async () => {
    const { tx, createMany, findMany } = buildTx([first, second]);

    await persistSessionTokenEvents(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      buildSession([first, second]),
      false
    );

    expect(createMany).not.toHaveBeenCalled();
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(findMany.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        where: {
          agentSessionId: ARTIFACT_ID,
          eventCreatedAt: {
            gte: new Date(first.createdAt),
            lte: new Date(second.createdAt),
          },
          session: { artifact: { organizationId: ORGANIZATION_ID } },
        },
        orderBy: { eventCreatedAt: "asc" },
        take: 2,
      })
    );
  });

  it("inserts and verifies only the events the stored rows lack", async () => {
    const { tx, createMany, findMany } = buildTx([first]);

    await persistSessionTokenEvents(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      buildSession([first, second]),
      false
    );

    expect(
      createMany.mock.calls[0]?.[0].data.map(
        (row: { externalEventId: string }) => row.externalEventId
      )
    ).toEqual([second.externalEventId]);
    expect(findMany.mock.calls[1]?.[0].where.externalEventId).toEqual({
      in: [second.externalEventId],
    });
  });

  it("fails a stored row under the transport id that the time read does not reach", async () => {
    const { tx } = buildTx([first]);

    await expect(
      persistSessionTokenEvents(
        tx,
        ARTIFACT_ID,
        ORGANIZATION_ID,
        buildSession([{ ...first, createdAt: second.createdAt }]),
        false
      )
    ).rejects.toThrow("token_event_transport_identity_collision");
  });

  it("fails closed when a concurrent winner lands under the transport id", async () => {
    const { tx } = buildTx([], {
      concurrentWinner: buildTokenEvent({ outputTokens: 999 }),
    });

    await expect(
      persistSessionTokenEvents(
        tx,
        ARTIFACT_ID,
        ORGANIZATION_ID,
        buildSession([first]),
        false
      )
    ).rejects.toThrow("token_event_transport_identity_collision");
  });

  it("chunks a payload out of time order by event time", async () => {
    const events = Array.from({ length: 501 }, (_, index) =>
      buildTokenEvent({
        externalEventId: `transport-${index}`,
        createdAt: new Date(Date.UTC(2026, 7, 2, 12, 0, index)).toISOString(),
      })
    );
    const { tx, createMany } = buildTx([]);

    await persistSessionTokenEvents(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      buildSession([...events].reverse()),
      false
    );

    expect(
      createMany.mock.calls.map((call) =>
        call[0].data.map(
          (row: { externalEventId: string }) => row.externalEventId
        )
      )
    ).toEqual([
      events.slice(0, 500).map((event) => event.externalEventId),
      [events[500]?.externalEventId],
    ]);
  });

  it("inserts nothing for a replay whose instant straddles the chunk boundary", async () => {
    const events = Array.from({ length: 510 }, (_, index) =>
      buildTokenEvent({
        externalEventId: `transport-${index}`,
        createdAt: new Date(
          Date.UTC(2026, 7, 2, 12, 0, Math.min(index, 490))
        ).toISOString(),
      })
    );
    const { tx, createMany, findMany } = buildTx(events);

    await persistSessionTokenEvents(
      tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      buildSession(events),
      false
    );

    expect(createMany).not.toHaveBeenCalled();
    expect(findMany.mock.calls.map((call) => call[0].take)).toEqual([510, 20]);
  });
});

function buildTokenEvent(
  overrides: Partial<SyncedAgentSessionTokenEvent> = {}
): SyncedAgentSessionTokenEvent {
  return {
    externalEventId: "transport-1",
    model: "provider-neutral-model",
    inputTokens: 10,
    outputTokens: 20,
    cacheReadTokens: 30,
    cacheWriteTokens: 40,
    createdAt: "2026-08-02T12:00:00.000Z",
    ...overrides,
  };
}

function buildSession(tokenEvents: SyncedAgentSessionTokenEvent[]) {
  return { tokenEvents } as SyncedAgentSession;
}

function buildTx(
  storedEvents: SyncedAgentSessionTokenEvent[],
  options: { concurrentWinner?: SyncedAgentSessionTokenEvent } = {}
) {
  const rows = new Map(
    storedEvents.map((event) => [event.externalEventId, toStoredRow(event)])
  );
  const createMany = vi.fn().mockImplementation(({ data }) => {
    const winner = options.concurrentWinner;
    if (winner) {
      rows.set(winner.externalEventId, toStoredRow(winner));
    }
    let count = 0;
    for (const row of data) {
      if (!rows.has(row.externalEventId)) {
        rows.set(row.externalEventId, {
          externalEventId: row.externalEventId,
          agentExternalId: row.agentExternalId,
          model: row.model,
          inputTokens: BigInt(row.inputTokens),
          outputTokens: BigInt(row.outputTokens),
          cacheReadTokens: BigInt(row.cacheReadTokens),
          cacheWriteTokens: BigInt(row.cacheWriteTokens),
          eventCreatedAt: row.eventCreatedAt,
        });
        count += 1;
      }
    }
    return Promise.resolve({ count });
  });
  const executeRaw = vi
    .fn()
    .mockImplementation((strings: TemplateStringsArray, ...values) =>
      createMany({
        data: decodeInsertRows(Prisma.sql(strings, ...values).values),
        skipDuplicates: true,
      }).then(({ count }: { count: number }) => count)
    );
  const findMany = vi.fn().mockImplementation(({ where, take }) => {
    if (where.externalEventId) {
      const ids = new Set(where.externalEventId.in);
      return Promise.resolve(
        [...rows.values()].filter((row) => ids.has(row.externalEventId))
      );
    }
    const { gte, lte } = where.eventCreatedAt;
    return Promise.resolve(
      [...rows.values()]
        .filter(
          (row) =>
            row.eventCreatedAt.getTime() >= gte.getTime() &&
            row.eventCreatedAt.getTime() <= lte.getTime()
        )
        .sort(
          (left, right) =>
            left.eventCreatedAt.getTime() - right.eventCreatedAt.getTime()
        )
        .slice(0, take)
    );
  });
  const executeRawUnsafe = vi.fn().mockResolvedValue(0);
  const updateMany = vi.fn().mockResolvedValue({ count: 0 });
  const tx = {
    agentSessionTokenEvent: { createMany, findMany, updateMany },
    $executeRaw: executeRaw,
    $executeRawUnsafe: executeRawUnsafe,
  } as unknown as AgentSessionUpsertTx;
  return { tx, createMany, findMany, updateMany, executeRawUnsafe };
}

function toStoredRow(event: SyncedAgentSessionTokenEvent) {
  return {
    externalEventId: event.externalEventId,
    agentExternalId: event.agentExternalId ?? null,
    model: event.model,
    inputTokens: BigInt(event.inputTokens),
    outputTokens: BigInt(event.outputTokens),
    cacheReadTokens: BigInt(event.cacheReadTokens),
    cacheWriteTokens: BigInt(event.cacheWriteTokens),
    eventCreatedAt: new Date(event.createdAt),
  };
}

function ownerWrites(executeRawUnsafe: ReturnType<typeof vi.fn>) {
  const call = executeRawUnsafe.mock.calls.find((args) =>
    String(args[0]).includes("SET agent_external_id")
  );
  return call ? call.slice(2, -1) : [];
}

describe("token-event agent owner (ISS-12552, PRD-800)", () => {
  afterEach(() => {
    flag.on = true;
  });

  async function persist(
    stored: SyncedAgentSessionTokenEvent[],
    incoming: SyncedAgentSessionTokenEvent[]
  ) {
    const harness = buildTx(stored);
    await persistSessionTokenEvents(
      harness.tx,
      ARTIFACT_ID,
      ORGANIZATION_ID,
      buildSession(incoming),
      true
    );
    return harness;
  }

  it("replaces a stored owner with a different incoming one, without rejecting the event", async () => {
    const { executeRawUnsafe } = await persist(
      [buildTokenEvent({ agentExternalId: "agent-lane" })],
      [buildTokenEvent({ agentExternalId: "agent-other" })]
    );

    expect(ownerWrites(executeRawUnsafe)).toEqual([
      "transport-1",
      "agent-other",
    ]);
    expect(metrics.emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.TokenEventAgentOwnerChanged,
        level: "info",
        status: "info",
        count: 1,
      })
    );
  });

  it("leaves a stored owner when an older client omits the field", async () => {
    const { executeRawUnsafe } = await persist(
      [
        buildTokenEvent({ agentExternalId: "agent-lane" }),
        buildTokenEvent({
          externalEventId: "transport-2",
          agentExternalId: "agent-lane",
        }),
      ],
      [
        buildTokenEvent(),
        buildTokenEvent({
          externalEventId: "transport-2",
          agentExternalId: null,
        }),
      ]
    );

    expect(ownerWrites(executeRawUnsafe)).toEqual([]);
  });

  it("clears a stored owner when the client states the main agent", async () => {
    const { executeRawUnsafe } = await persist(
      [buildTokenEvent({ agentExternalId: "agent-lane" })],
      [buildTokenEvent({ agentExternalId: PARENT_AGENT_EXTERNAL_ID })]
    );

    expect(ownerWrites(executeRawUnsafe)).toEqual(["transport-1", null]);
  });

  it("fills an owner the stored row lacks, and logs the fill as a change (PRD-800)", async () => {
    const { executeRawUnsafe } = await persist(
      [buildTokenEvent()],
      [buildTokenEvent({ agentExternalId: "agent-lane" })]
    );

    expect(ownerWrites(executeRawUnsafe)).toEqual([
      "transport-1",
      "agent-lane",
    ]);
    expect(metrics.emitTelemetryMetric).toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.TokenEventAgentOwnerChanged,
        count: 1,
      })
    );
  });

  it("stores the main agent's first insert as no owner", async () => {
    const { createMany } = await persist(
      [],
      [buildTokenEvent({ agentExternalId: PARENT_AGENT_EXTERNAL_ID })]
    );

    expect(createMany.mock.calls[0]?.[0].data).toEqual([
      expect.objectContaining({ agentExternalId: null }),
    ]);
  });

  it("stores a new event's sent owner, and the main agent as no owner, while the flag is off", async () => {
    flag.on = false;
    const { createMany } = await persist(
      [],
      [
        buildTokenEvent({ agentExternalId: "agent-lane" }),
        buildTokenEvent({
          externalEventId: "transport-2",
          agentExternalId: PARENT_AGENT_EXTERNAL_ID,
        }),
      ]
    );

    expect(createMany.mock.calls[0]?.[0].data).toEqual([
      expect.objectContaining({ agentExternalId: "agent-lane" }),
      expect.objectContaining({ agentExternalId: null }),
    ]);
  });

  it("keeps a stored owner the client moved to the main agent while the flag is off", async () => {
    flag.on = false;
    const { executeRawUnsafe } = await persist(
      [buildTokenEvent({ agentExternalId: "agent-lane" })],
      [buildTokenEvent({ agentExternalId: PARENT_AGENT_EXTERNAL_ID })]
    );

    expect(ownerWrites(executeRawUnsafe)).toEqual([]);
  });

  it("keeps a stored owner the client changed, without rejecting the event, while the flag is off", async () => {
    flag.on = false;
    const { executeRawUnsafe } = await persist(
      [buildTokenEvent({ agentExternalId: "agent-lane" })],
      [buildTokenEvent({ agentExternalId: "agent-other" })]
    );

    expect(ownerWrites(executeRawUnsafe)).toEqual([]);
    expect(metrics.emitTelemetryMetric).not.toHaveBeenCalledWith(
      expect.objectContaining({
        metric: SessionSyncMetric.TokenEventAgentOwnerChanged,
      })
    );
  });

  it("keeps the owner when one payload repeats an event with and without it", async () => {
    const { createMany } = await persist(
      [],
      [buildTokenEvent({ agentExternalId: "agent-lane" }), buildTokenEvent()]
    );

    expect(createMany.mock.calls[0]?.[0].data).toEqual([
      expect.objectContaining({ agentExternalId: "agent-lane" }),
    ]);
  });
});

const INSERT_COLUMNS = [
  "id",
  "agentSessionId",
  "externalEventId",
  "agentExternalId",
  "model",
  "inputTokens",
  "outputTokens",
  "cacheReadTokens",
  "cacheWriteTokens",
  "estimatedCost",
  "costCompleteness",
  "costCompletenessReason",
  "subscriptionEquivalentCost",
  "apiEstimatedCost",
  "sourceIdentity",
  "eventCreatedAt",
] as const;

function decodeInsertRows(values: readonly unknown[]) {
  const rowValues =
    values.length % INSERT_COLUMNS.length === 0 ? values : values.slice(0, -4);
  if (rowValues.length % INSERT_COLUMNS.length !== 0) {
    throw new Error("the insert's bound values do not split into rows");
  }
  const rows: Record<string, unknown>[] = [];
  for (
    let start = 0;
    start < rowValues.length;
    start += INSERT_COLUMNS.length
  ) {
    const { sourceIdentity, ...row } = Object.fromEntries(
      INSERT_COLUMNS.map((column, index) => [column, rowValues[start + index]])
    );
    rows.push(
      typeof sourceIdentity === "string"
        ? { ...row, sourceIdentity: JSON.parse(sourceIdentity) }
        : row
    );
  }
  return rows.sort((left, right) =>
    String(left.id) < String(right.id) ? -1 : 1
  );
}
