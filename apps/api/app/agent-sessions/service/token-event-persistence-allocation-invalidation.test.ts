import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { asUpsertTx } from "@/__tests__/support/agent-sessions/attribution/allocation-invalidation.test-helpers";

const recordSessionAllocationInvalidation = vi.hoisted(() => vi.fn());
vi.mock("./attribution/allocation-invalidation-sink", () => ({
  recordSessionAllocationInvalidation,
}));

vi.mock("@/lib/attribution-evidence-policy-feature", () => ({
  isAttributionEvidenceReadOnForOrganization: () => false,
}));

const { persistSessionTokenEvents } = await import("./token-event-persistence");

const ORGANIZATION = "aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa";
const SESSION = "cccccccc-cccc-7ccc-8ccc-cccccccccccc";

function tokenEvent(): NonNullable<SyncedAgentSession["tokenEvents"]>[number] {
  return {
    externalEventId: "event-1",
    model: "claude-sonnet-4",
    inputTokens: 10,
    outputTokens: 20,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    createdAt: "2026-10-20T09:30:00.000Z",
  };
}

function txInsertingEvent() {
  const findMany = vi
    .fn()
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce([toStoredRow()]);
  return asUpsertTx({
    agentSessionTokenEvent: { findMany },
    $executeRaw: () => Promise.resolve(1),
  });
}

function txWithStoredEvent() {
  return asUpsertTx({
    agentSessionTokenEvent: {
      createMany: () => Promise.resolve({ count: 0 }),
      findMany: () => Promise.resolve([toStoredRow()]),
    },
    $executeRawUnsafe: () => Promise.resolve(0),
  });
}

function toStoredRow() {
  const event = tokenEvent();
  return {
    externalEventId: event.externalEventId,
    agentExternalId: null,
    model: event.model,
    inputTokens: BigInt(event.inputTokens),
    outputTokens: BigInt(event.outputTokens),
    cacheReadTokens: BigInt(event.cacheReadTokens),
    cacheWriteTokens: BigInt(event.cacheWriteTokens),
    eventCreatedAt: new Date(event.createdAt),
  };
}

beforeEach(() => {
  recordSessionAllocationInvalidation.mockClear();
});

describe("persistSessionTokenEvents allocation invalidation", () => {
  it("names the session whose token events it wrote", async () => {
    await persistSessionTokenEvents(
      txInsertingEvent(),
      SESSION,
      ORGANIZATION,
      { tokenEvents: [tokenEvent()] } as SyncedAgentSession,
      false
    );

    expect(recordSessionAllocationInvalidation).toHaveBeenCalledWith({
      organizationId: ORGANIZATION,
      sessionIds: [SESSION],
    });
  });

  it("names the session whose stored event a correction changed", async () => {
    const tx = asUpsertTx({
      agentSessionTokenEvent: {
        findMany: () => Promise.resolve([toStoredRow()]),
      },
      $executeRawUnsafe: () => Promise.resolve(1),
    });

    await persistSessionTokenEvents(
      tx,
      SESSION,
      ORGANIZATION,
      {
        tokenEvents: [{ ...tokenEvent(), estimatedCostUsd: 0.5 }],
      } as SyncedAgentSession,
      true
    );

    expect(recordSessionAllocationInvalidation).toHaveBeenCalledWith({
      organizationId: ORGANIZATION,
      sessionIds: [SESSION],
    });
  });

  it("names nothing for a replay of an event already stored (ISS-13922)", async () => {
    await persistSessionTokenEvents(
      txWithStoredEvent(),
      SESSION,
      ORGANIZATION,
      {
        tokenEvents: [{ ...tokenEvent(), estimatedCostUsd: 0.5 }],
      } as SyncedAgentSession,
      true
    );

    expect(recordSessionAllocationInvalidation).not.toHaveBeenCalled();
  });

  it("names nothing for a payload carrying no token events", async () => {
    await persistSessionTokenEvents(
      asUpsertTx({}),
      SESSION,
      ORGANIZATION,
      {} as SyncedAgentSession,
      false
    );

    expect(recordSessionAllocationInvalidation).not.toHaveBeenCalled();
  });
});
