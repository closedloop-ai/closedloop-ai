import {
  SessionMeshRecipientOutcome,
  SessionMeshRecipientPresence,
} from "@repo/api/src/types/session-mesh";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type MeshDb,
  resetMeshDb,
} from "@/__tests__/support/session-mesh/session-mesh-db.test-helpers";
import { readAuthoredMessageStatus } from "./publish-status";

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withDb: (
    await import(
      "@/__tests__/support/session-mesh/session-mesh-db.test-helpers"
    )
  ).meshWithDb(),
}));

const NOW = new Date("2026-09-25T12:00:00.000Z");
const ORG = "0199a1b2-0000-7000-8000-000000000001";
const USER = "0199a1b2-0000-7000-8000-000000000002";
const MESSAGE_ID = "0199a1b2-0000-7000-8000-0000000000aa";
const QUEUED_AT = new Date("2026-09-25T11:00:00.000Z");
const LIVE = {
  presence: SessionMeshRecipientPresence.Live,
  expiresAt: "2026-09-25T11:01:30.000Z",
};

let db: MeshDb;

function storedMessage(expiresAt: Date) {
  return {
    id: MESSAGE_ID,
    kind: "request",
    idempotencyKey: "docker-budget-1",
    authorAgentId: "claude:sender",
    createdAt: QUEUED_AT,
    expiresAt,
  };
}

function delivery(recipientAgentId: string, status: string) {
  return {
    recipientAgentId,
    status,
    queuedAt: QUEUED_AT,
    deliveredAt: null,
    acknowledgedAt: null,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  db = resetMeshDb();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("readAuthoredMessageStatus (ISS-14107 AC-18)", () => {
  it("AC-18 joins each named recipient's publish outcome with its delivery as it stands now", async () => {
    db.sessionMeshMessage.findFirst.mockResolvedValue(
      storedMessage(new Date("2026-09-25T13:00:00.000Z"))
    );
    db.sessionMeshDelivery.findMany.mockResolvedValue([
      { ...delivery("claude:read-it", "acknowledged"), acknowledgedAt: NOW },
      delivery("claude:waiting", "queued"),
      delivery("claude:relevance-peer", "delivered"),
    ]);
    db.sessionMeshMetricEvent.findFirst.mockResolvedValue({
      metadata: {
        recipientOutcomes: [
          {
            agentId: "claude:read-it",
            outcome: SessionMeshRecipientOutcome.Queued,
            ...LIVE,
          },
          {
            agentId: "claude:waiting",
            outcome: SessionMeshRecipientOutcome.Queued,
            ...LIVE,
          },
          {
            agentId: "claude:nobody",
            outcome: SessionMeshRecipientOutcome.UnknownAgent,
          },
        ],
      },
    });

    const status = await readAuthoredMessageStatus({
      organizationId: ORG,
      userId: USER,
      messageId: MESSAGE_ID,
    });

    expect(status).toMatchObject({
      message: { id: MESSAGE_ID, idempotencyKey: "docker-budget-1" },
      deliveries: 3,
      recipients: [
        {
          agentId: "claude:read-it",
          outcome: "queued",
          delivery: { status: "acknowledged", acknowledgedAt: NOW },
        },
        {
          agentId: "claude:waiting",
          outcome: "queued",
          delivery: { status: "queued" },
        },
        { agentId: "claude:nobody", outcome: "unknown_agent" },
      ],
    });
    expect(status?.recipients?.[2]).not.toHaveProperty("delivery");
  });

  it("AC-18 reads only a message the caller published in the caller's organization, by id or by key", async () => {
    db.sessionMeshMessage.findFirst.mockResolvedValue(null);

    await expect(
      readAuthoredMessageStatus({
        organizationId: ORG,
        userId: USER,
        idempotencyKey: "docker-budget-1",
      })
    ).resolves.toBeNull();
    await readAuthoredMessageStatus({
      organizationId: ORG,
      userId: USER,
      messageId: MESSAGE_ID,
    });

    expect(
      db.sessionMeshMessage.findFirst.mock.calls.map((call) => call[0].where)
    ).toEqual([
      {
        organizationId: ORG,
        authorUserId: USER,
        idempotencyKey: "docker-budget-1",
      },
      { organizationId: ORG, authorUserId: USER, id: MESSAGE_ID },
    ]);
    expect(db.sessionMeshDelivery.findMany).not.toHaveBeenCalled();
  });

  it("reports a pending delivery of an expired message as expired, and leaves a delivered one alone", async () => {
    db.sessionMeshMessage.findFirst.mockResolvedValue(
      storedMessage(new Date("2026-09-25T11:30:00.000Z"))
    );
    db.sessionMeshDelivery.findMany.mockResolvedValue([
      delivery("claude:never-polled", "queued"),
      delivery("claude:got-it", "delivered"),
    ]);
    db.sessionMeshMetricEvent.findFirst.mockResolvedValue({
      metadata: {
        recipientOutcomes: [
          {
            agentId: "claude:never-polled",
            outcome: SessionMeshRecipientOutcome.Queued,
            ...LIVE,
          },
          {
            agentId: "claude:got-it",
            outcome: SessionMeshRecipientOutcome.Queued,
            ...LIVE,
          },
        ],
      },
    });

    const status = await readAuthoredMessageStatus({
      organizationId: ORG,
      userId: USER,
      messageId: MESSAGE_ID,
    });

    expect(
      status?.recipients?.map((recipient) => recipient.delivery?.status)
    ).toEqual(["expired", "delivered"]);
  });

  it("gives the count and no recipient list for a message published before outcomes were stored", async () => {
    db.sessionMeshMessage.findFirst.mockResolvedValue(
      storedMessage(new Date("2026-09-25T13:00:00.000Z"))
    );
    db.sessionMeshDelivery.findMany.mockResolvedValue([
      delivery("claude:someone", "queued"),
    ]);
    db.sessionMeshMetricEvent.findFirst.mockResolvedValue({
      metadata: { kind: "request", recipients: 1 },
    });

    const status = await readAuthoredMessageStatus({
      organizationId: ORG,
      userId: USER,
      messageId: MESSAGE_ID,
    });

    expect(status).toMatchObject({ deliveries: 1 });
    expect(status).not.toHaveProperty("recipients");
  });
});
