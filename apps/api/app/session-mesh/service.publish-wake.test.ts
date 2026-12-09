import {
  SessionMeshPublishOrigin,
  SessionMeshRecipientOutcome,
  SessionMeshRecipientWake,
} from "@repo/api/src/types/session-mesh";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  arrangeFreshPublish,
  deliveryRows,
  message,
  NOW,
  PEER_USER,
  peer,
  publish,
  USER,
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

const IDLE = "claude:my-idle-session";

function recipient(
  overrides: { userId?: string; context?: unknown; expiresAt?: Date } = {}
) {
  return {
    ...peer(IDLE, {}, overrides.userId ?? USER),
    context: "context" in overrides ? overrides.context : { wakeable: true },
    ...(overrides.expiresAt ? { expiresAt: overrides.expiresAt } : {}),
  };
}

function direct(origin?: SessionMeshPublishOrigin) {
  return message({
    kind: "request",
    recipientAgentIds: [IDLE],
    ...(origin ? { origin } : {}),
  });
}

async function publishedWake(input = direct(SessionMeshPublishOrigin.Command)) {
  const result = await publish(input);
  return {
    outcome: result.ok ? result.value.recipients?.[0] : undefined,
    relevance: deliveryRows()[0]?.relevance,
  };
}

describe("sessionMeshService.publish, waking an idle recipient (ISS-14107 AC-35, AC-39)", () => {
  it("marks the delivery for wake and tells the sender, for a message an agent sent by name to a wakeable session of the same user", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([recipient()]);

    expect(await publishedWake()).toEqual({
      outcome: expect.objectContaining({
        agentId: IDLE,
        outcome: SessionMeshRecipientOutcome.Queued,
        wake: SessionMeshRecipientWake.IdleWake,
      }),
      relevance: { explicit: true, wake: true },
    });
  });

  it.each([
    ["another user's session", () => recipient({ userId: PEER_USER })],
    [
      "a session that does not say it can be woken",
      () => recipient({ context: { wakeable: false } }),
    ],
    [
      "a session on a Desktop older than waking, which says nothing",
      () => recipient({ context: {} }),
    ],
    [
      "a session whose context is not an object",
      () => recipient({ context: null }),
    ],
    [
      "a session whose presence expired",
      () => recipient({ expiresAt: new Date(NOW.getTime() - 1000) }),
    ],
  ])(
    "does not mark a wake for %s, and tells the sender next turn",
    async (_name, row) => {
      arrangeFreshPublish();
      db.sessionMeshPresence.findMany.mockResolvedValue([row()]);

      expect(await publishedWake()).toEqual({
        outcome: expect.objectContaining({
          wake: SessionMeshRecipientWake.NextTurn,
        }),
        relevance: { explicit: true },
      });
    }
  );

  it.each([
    ["automatic", SessionMeshPublishOrigin.Automatic],
    ["absent, which is what an older Desktop sends", undefined],
  ])(
    "does not mark a wake when the publish origin is %s",
    async (_name, origin) => {
      arrangeFreshPublish();
      db.sessionMeshPresence.findMany.mockResolvedValue([recipient()]);

      expect(await publishedWake(direct(origin))).toEqual({
        outcome: expect.objectContaining({
          wake: SessionMeshRecipientWake.NextTurn,
        }),
        relevance: { explicit: true },
      });
    }
  );

  it("does not mark a wake for a delivery held for a digest", async () => {
    arrangeFreshPublish();
    db.sessionMeshSubscription.findMany.mockResolvedValue([
      { userId: USER, muted: false, digestOnly: true },
    ]);
    db.sessionMeshPresence.findMany.mockResolvedValue([recipient()]);

    expect(await publishedWake()).toEqual({
      outcome: expect.objectContaining({
        outcome: SessionMeshRecipientOutcome.Held,
        wake: SessionMeshRecipientWake.NextTurn,
      }),
      relevance: { explicit: true },
    });
  });

  it("never marks a relevance-routed message for wake, even from the same user's command", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      { ...recipient(), paths: ["src/a.ts"] },
    ]);

    await publish(message({ origin: SessionMeshPublishOrigin.Command }));

    expect(deliveryRows()).toHaveLength(1);
    expect(deliveryRows()[0].relevance).not.toHaveProperty("wake");
  });

  it("says nothing about waking for a recipient that got no delivery", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([]);

    const result = await publish(direct(SessionMeshPublishOrigin.Command));

    expect(result.ok && result.value.recipients).toEqual([
      { agentId: IDLE, outcome: SessionMeshRecipientOutcome.UnknownAgent },
    ]);
  });
});
