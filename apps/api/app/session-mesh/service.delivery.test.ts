import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type MeshDb,
  meshDbState,
  resetMeshDb,
} from "@/__tests__/support/session-mesh/session-mesh-db.test-helpers";
import { sessionMeshService } from "./service";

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

let db: MeshDb;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  db = resetMeshDb();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("sessionMeshService delivery reads and writes", () => {
  it("returns a stored subscription as-is", async () => {
    db.sessionMeshSubscription.findFirst.mockResolvedValue({
      muted: true,
      digestOnly: false,
    });
    const input = { organizationId: ORG, userId: USER, repository: "r" };

    await expect(sessionMeshService.subscription(input)).resolves.toEqual({
      muted: true,
      digestOnly: false,
    });
    expect(db.sessionMeshSubscription.findFirst).toHaveBeenCalledWith({
      where: input,
      select: { muted: true, digestOnly: true },
    });
  });

  it("defaults a missing subscription to unmuted, immediate delivery", async () => {
    db.sessionMeshSubscription.findFirst.mockResolvedValue(null);

    await expect(
      sessionMeshService.subscription({
        organizationId: ORG,
        userId: USER,
        repository: "r",
      })
    ).resolves.toEqual({ muted: false, digestOnly: false });
  });

  it("reads one live message for its recipient agent", async () => {
    const delivery = { id: "d-1", message: { id: MESSAGE_ID } };
    db.sessionMeshDelivery.findFirst.mockResolvedValue(delivery);

    await expect(
      sessionMeshService.messageForRecipient({
        organizationId: ORG,
        userId: USER,
        agentId: "agent-1",
        messageId: MESSAGE_ID,
      })
    ).resolves.toEqual(delivery);
    expect(db.sessionMeshDelivery.findFirst).toHaveBeenCalledWith({
      where: {
        organizationId: ORG,
        recipientUserId: USER,
        recipientAgentId: "agent-1",
        messageId: MESSAGE_ID,
        message: { expiresAt: { gt: NOW } },
      },
      include: { message: true },
    });
  });

  it("acknowledges only still-open deliveries for the owned agent", async () => {
    db.sessionMeshDelivery.updateManyAndReturn.mockResolvedValue([
      { id: "d-1" },
      { id: "d-2" },
    ]);

    await expect(
      sessionMeshService.acknowledge({
        organizationId: ORG,
        userId: USER,
        ack: { agentId: "agent-1", messageIds: [MESSAGE_ID] },
      })
    ).resolves.toEqual({ count: 2 });
    expect(db.sessionMeshDelivery.updateManyAndReturn).toHaveBeenCalledWith({
      where: {
        organizationId: ORG,
        recipientUserId: USER,
        recipientAgentId: "agent-1",
        messageId: { in: [MESSAGE_ID] },
        status: { in: ["queued", "attempted", "held", "delivered"] },
      },
      data: { acknowledgedAt: NOW, status: "acknowledged" },
      select: { id: true },
    });
  });

  it("upserts a subscription on the org/user/repository key", async () => {
    const input = {
      organizationId: ORG,
      userId: USER,
      repository: "r",
      muted: false,
      digestOnly: true,
    };
    db.sessionMeshSubscription.upsert.mockResolvedValue({ id: "sub-1" });

    await expect(sessionMeshService.upsertSubscription(input)).resolves.toEqual(
      { id: "sub-1" }
    );
    expect(db.sessionMeshSubscription.upsert).toHaveBeenCalledWith({
      where: {
        organizationId_userId_repository: {
          organizationId: ORG,
          userId: USER,
          repository: "r",
        },
      },
      create: input,
      update: { muted: false, digestOnly: true },
    });
  });
});

describe("sessionMeshService.disposition", () => {
  const baseWhere = {
    organizationId: ORG,
    recipientUserId: USER,
    recipientAgentId: "agent-1",
    messageId: MESSAGE_ID,
  };

  it.each([
    {
      status: "delivered" as const,
      eligible: ["queued", "attempted", "held"],
      stamps: {
        deliveredAt: NOW,
        attemptedAt: NOW,
        attemptCount: { increment: 1 },
      },
    },
    {
      status: "acknowledged" as const,
      eligible: ["delivered", "held", "queued", "attempted"],
      stamps: { acknowledgedAt: NOW },
    },
    {
      status: "held" as const,
      eligible: ["queued", "attempted", "held", "delivered"],
      stamps: { heldAt: NOW },
    },
    {
      status: "refused" as const,
      eligible: ["queued", "attempted", "held", "delivered"],
      stamps: { refusedAt: NOW },
    },
    {
      status: "dismissed" as const,
      eligible: ["queued", "attempted", "held", "delivered"],
      stamps: { dismissedAt: NOW },
    },
  ])(
    "moves an eligible delivery to $status with only its own timestamp",
    async ({ status, eligible, stamps }) => {
      db.sessionMeshDelivery.updateMany.mockResolvedValue({ count: 1 });

      await expect(
        sessionMeshService.disposition({
          organizationId: ORG,
          userId: USER,
          agentId: "agent-1",
          messageId: MESSAGE_ID,
          status,
        })
      ).resolves.toEqual({ count: 1 });
      expect(meshDbState.calls).toEqual([{ kind: "tx", options: undefined }]);
      expect(
        db.sessionMeshDelivery.updateMany.mock.calls[0]?.[0]
      ).toStrictEqual({
        where: { ...baseWhere, status: { in: eligible } },
        data: { status, ...stamps },
      });
      expect(db.sessionMeshMetricEvent.create.mock.calls[0]?.[0]).toStrictEqual(
        {
          data: {
            organizationId: ORG,
            userId: USER,
            agentId: "agent-1",
            messageId: MESSAGE_ID,
            eventType: `delivery_${status}`,
            metadata: {},
          },
          select: { id: true },
        }
      );
    }
  );

  it("records a supplied reason on the delivery and the metric event", async () => {
    db.sessionMeshDelivery.updateMany.mockResolvedValue({ count: 1 });

    await sessionMeshService.disposition({
      organizationId: ORG,
      userId: USER,
      agentId: "agent-1",
      messageId: MESSAGE_ID,
      status: "refused",
      reason: "busy",
    });

    expect(db.sessionMeshDelivery.updateMany).toHaveBeenCalledWith({
      where: {
        ...baseWhere,
        status: { in: ["queued", "attempted", "held", "delivered"] },
      },
      data: { status: "refused", refusedAt: NOW, failureReason: "busy" },
    });
    expect(
      db.sessionMeshMetricEvent.create.mock.calls[0]?.[0].data.metadata
    ).toEqual({ reason: "busy" });
  });

  it("captures coordination evidence in the actual successful delivery transaction", async () => {
    db.sessionMeshDelivery.updateMany.mockResolvedValue({ count: 1 });
    db.sessionMeshDelivery.findMany.mockResolvedValue([
      {
        id: "0199a1b2-0000-7000-8000-0000000000bb",
        message: {
          id: MESSAGE_ID,
          authorUserId: USER,
          authorAgentId: "codex:author-session",
          lineage: { sessionId: "author-session" },
          authorIdentity: null,
        },
      },
    ]);
    db.sessionMeshPresence.findFirst.mockResolvedValue({
      harness: "claude",
      lineage: {},
    });
    await sessionMeshService.disposition({
      organizationId: ORG,
      userId: USER,
      agentId: "claude:receiver-child",
      messageId: MESSAGE_ID,
      status: "delivered",
    });
    expect(db.sessionMeshCoordinationEvent.createMany).toHaveBeenCalledWith(
      expect.objectContaining({
        skipDuplicates: true,
        data: [
          expect.objectContaining({
            organizationId: ORG,
            messageId: MESSAGE_ID,
            authorIdentity: expect.objectContaining({
              externalSessionId: "author-session",
            }),
            recipientIdentity: expect.objectContaining({
              agentId: "claude:receiver-child",
              externalSessionId: "receiver-child",
            }),
          }),
        ],
      })
    );
    expect(meshDbState.calls).toEqual([{ kind: "tx", options: undefined }]);
  });

  it("records no metric event when nothing was eligible to move", async () => {
    db.sessionMeshDelivery.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      sessionMeshService.disposition({
        organizationId: ORG,
        userId: USER,
        agentId: "agent-1",
        messageId: MESSAGE_ID,
        status: "held",
      })
    ).resolves.toEqual({ count: 0 });
    expect(db.sessionMeshMetricEvent.create).not.toHaveBeenCalled();
  });
});

describe("sessionMeshService.deliveryHistory", () => {
  it("deliveryHistory returns only the messages of the first page", async () => {
    const row = {
      id: "d-1",
      status: "delivered",
      message: { expiresAt: new Date(NOW.getTime() + 1000) },
    };
    db.sessionMeshDelivery.findMany.mockResolvedValue([row]);

    await expect(
      sessionMeshService.deliveryHistory({
        organizationId: ORG,
        userId: USER,
        agentId: "agent-1",
      })
    ).resolves.toEqual([row]);
  });
});
