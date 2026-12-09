import {
  SessionMeshRecipientOutcome,
  SessionMeshRecipientPresence,
  SessionMeshRecipientWake,
} from "@repo/api/src/types/session-mesh";
import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  arrangeFreshPublish,
  deliveryRows,
  MESSAGE_ID,
  message,
  NOW,
  ORG,
  peer,
  publish,
} from "@/__tests__/support/session-mesh/publish.test-fixtures";
import {
  type MeshDb,
  resetMeshDb,
} from "@/__tests__/support/session-mesh/session-mesh-db.test-helpers";

vi.mock("@repo/database", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  withDb: (
    await import(
      "@/__tests__/support/session-mesh/session-mesh-db.test-helpers"
    )
  ).meshWithDb(),
}));

let db: MeshDb;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  db = resetMeshDb();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("sessionMeshService.publish named recipient outcomes (ISS-14107)", () => {
  const LIVE = new Date("2026-09-25T12:01:30.000Z");
  const EXPIRED = new Date("2026-09-18T09:00:00.000Z");
  const live = {
    presence: SessionMeshRecipientPresence.Live,
    expiresAt: "2026-09-25T12:01:30.000Z",
  };

  it("AC-3 AC-4 AC-26 reports queued, held, unknown and author outcomes per named recipient, and delivers to one whose user muted the sender's repository", async () => {
    arrangeFreshPublish();
    db.sessionMeshSubscription.findMany.mockResolvedValue([
      { userId: "muted-user", muted: true, digestOnly: false },
      { userId: "digest-user", muted: false, digestOnly: true },
    ]);
    db.sessionMeshPresence.findMany.mockResolvedValue([
      { ...peer("queued-peer"), expiresAt: LIVE },
      { ...peer("held-peer", {}, "digest-user"), expiresAt: LIVE },
      { ...peer("muted-peer", {}, "muted-user"), expiresAt: LIVE },
    ]);

    const result = await publish(
      message({
        recipientAgentIds: [
          "queued-peer",
          "held-peer",
          "muted-peer",
          "missing-peer",
          "author-agent",
        ],
      })
    );

    expect(result).toMatchObject({
      ok: true,
      value: {
        deliveries: 3,
        recipients: [
          {
            agentId: "queued-peer",
            outcome: SessionMeshRecipientOutcome.Queued,
            ...live,
          },
          {
            agentId: "held-peer",
            outcome: SessionMeshRecipientOutcome.Held,
            ...live,
          },
          {
            agentId: "muted-peer",
            outcome: SessionMeshRecipientOutcome.Queued,
            ...live,
          },
          {
            agentId: "missing-peer",
            outcome: SessionMeshRecipientOutcome.UnknownAgent,
          },
          {
            agentId: "author-agent",
            outcome: SessionMeshRecipientOutcome.Author,
          },
        ],
      },
    });
  });

  it("AC-13 queues a message for a named recipient whose presence expired, and says it is not live and when it was last seen", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      {
        ...peer("ended-last-week"),
        expiresAt: EXPIRED,
        updatedAt: new Date("2026-09-18T08:58:30.000Z"),
      },
      { ...peer("still-open"), expiresAt: LIVE },
    ]);

    const result = await publish(
      message({ recipientAgentIds: ["ended-last-week", "still-open"] })
    );

    expect(deliveryRows().map((row: { status: string }) => row.status)).toEqual(
      ["queued", "queued"]
    );
    expect(result).toMatchObject({
      ok: true,
      value: {
        recipients: [
          {
            agentId: "ended-last-week",
            outcome: SessionMeshRecipientOutcome.Queued,
            presence: SessionMeshRecipientPresence.Expired,
            expiresAt: "2026-09-18T09:00:00.000Z",
            lastSeenAt: "2026-09-18T08:58:30.000Z",
          },
          {
            agentId: "still-open",
            outcome: SessionMeshRecipientOutcome.Queued,
            ...live,
          },
        ],
      },
    });
  });

  it("AC-4 reports a direct publish that reached nobody with zero deliveries and a reason per recipient", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([]);

    await expect(
      publish(message({ recipientAgentIds: ["gone-a", "gone-b"] }))
    ).resolves.toMatchObject({
      ok: true,
      value: {
        deliveries: 0,
        idempotent: false,
        recipients: [
          {
            agentId: "gone-a",
            outcome: SessionMeshRecipientOutcome.UnknownAgent,
          },
          {
            agentId: "gone-b",
            outcome: SessionMeshRecipientOutcome.UnknownAgent,
          },
        ],
      },
    });
  });

  it("AC-12 stores the outcomes in the publish metric row, where a replay reads them", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      { ...peer("queued-peer"), expiresAt: LIVE },
    ]);

    await publish(message({ recipientAgentIds: ["queued-peer", "gone"] }));

    expect(
      db.sessionMeshMetricEvent.create.mock.calls[0]?.[0].data.metadata
    ).toEqual({
      kind: "discovery",
      recipients: 1,
      recipientOutcomes: [
        {
          agentId: "queued-peer",
          outcome: SessionMeshRecipientOutcome.Queued,
          ...live,
          wake: SessionMeshRecipientWake.NextTurn,
        },
        { agentId: "gone", outcome: SessionMeshRecipientOutcome.UnknownAgent },
      ],
    });
  });
});

describe("sessionMeshService.publish server log (ISS-14107)", () => {
  it("writes one line for a publish that named recipients, with each outcome and no message content", async () => {
    const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([peer("queued-peer")]);

    await publish(
      message({
        recipientAgentIds: ["queued-peer", "gone"],
        summary: "the reservation is yours",
      })
    );

    expect(info).toHaveBeenCalledTimes(1);
    const line = String(info.mock.calls[0]?.[0]);
    expect(JSON.parse(line)).toMatchObject({
      level: "info",
      status: "ok",
      event: "session_mesh_named_publish",
      organizationId: ORG,
      authorAgentId: "author-agent",
      messageId: MESSAGE_ID,
      idempotent: false,
      deliveries: 1,
      named: 2,
      namedReached: 1,
      namedNotLive: 0,
      outcomes: { queued: 1, unknown_agent: 1 },
      recipients: [
        { agentId: "queued-peer", outcome: "queued" },
        { agentId: "gone", outcome: "unknown_agent" },
      ],
    });
    expect(line).not.toContain("the reservation is yours");
  });

  it("writes no line for a publish with no named recipient, or one that was refused", async () => {
    const info = vi.spyOn(log, "info").mockImplementation(() => undefined);
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([]);
    await publish();
    db.sessionMeshPresence.findFirst.mockResolvedValue(null);
    await publish(message({ recipientAgentIds: ["someone"] }));

    expect(info).not.toHaveBeenCalled();
  });
});
