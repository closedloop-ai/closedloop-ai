import { Status } from "@repo/api/src/types/result";
import {
  SESSION_MESH_NO_REPOSITORY,
  SessionMeshPublishOrigin,
  SessionMeshRecipientWake,
  sessionMeshPresenceValidator,
  sessionMeshPublishValidator,
} from "@repo/api/src/types/session-mesh";
import { sessionMeshPersonAgentId } from "@repo/api/src/types/session-mesh-local";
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
import { sessionMeshService } from "./service";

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

function wakeableRecipient(userId: string) {
  return { ...peer(IDLE, {}, userId), context: { wakeable: true } };
}

async function wakeFor(origin: SessionMeshPublishOrigin, userId: string) {
  arrangeFreshPublish();
  db.sessionMeshPresence.findMany.mockResolvedValue([
    wakeableRecipient(userId),
  ]);
  const result = await publish(
    message({ kind: "request", recipientAgentIds: [IDLE], origin })
  );
  return {
    wake: result.ok ? result.value.recipients?.[0]?.wake : undefined,
    relevance: deliveryRows()[0]?.relevance,
  };
}

describe("AC-009 a person's named message wakes like an agent's command (Q-002)", () => {
  it("marks a wake for the same user's wakeable session", async () => {
    expect(await wakeFor(SessionMeshPublishOrigin.Person, USER)).toEqual({
      wake: SessionMeshRecipientWake.IdleWake,
      relevance: { explicit: true, wake: true },
    });
  });

  it("does not wake another user's session", async () => {
    expect(await wakeFor(SessionMeshPublishOrigin.Person, PEER_USER)).toEqual({
      wake: SessionMeshRecipientWake.NextTurn,
      relevance: { explicit: true },
    });
  });
});

describe("AC-009 the person origin on the wire", () => {
  const body = {
    kind: "request",
    summary: "please look",
    idempotencyKey: "key-1",
    authorAgentId: sessionMeshPersonAgentId({
      userId: "user-1",
      computeTargetId: "machine-1",
    }),
    recipientAgentIds: [IDLE],
    workspace: {
      repository: SESSION_MESH_NO_REPOSITORY,
      revision: SESSION_MESH_NO_REPOSITORY,
    },
  };

  it("accepts origin person", () => {
    expect(
      sessionMeshPublishValidator.parse({ ...body, origin: "person" }).origin
    ).toBe(SessionMeshPublishOrigin.Person);
  });

  it("reads an origin it does not know as absent, which wakes nobody", () => {
    expect(
      sessionMeshPublishValidator.parse({ ...body, origin: "robot" }).origin
    ).toBeUndefined();
  });
});

describe("AC-009 Q-003 a routed person publish reaches none of the author's other sessions", () => {
  async function routedDeliveries(origin: SessionMeshPublishOrigin) {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      { ...wakeableRecipient(USER), paths: ["src/a.ts"] },
    ]);
    await publish(message({ origin }));
    return deliveryRows().length;
  }

  it("routes an agent's command to its user's overlapping session", async () => {
    expect(await routedDeliveries(SessionMeshPublishOrigin.Command)).toBe(1);
  });

  it("treats a routed person publish as automatic traffic", async () => {
    expect(await routedDeliveries(SessionMeshPublishOrigin.Person)).toBe(0);
  });
});

describe("AC-009 a terminal sender's Mesh ID is its own user's alone", () => {
  const ORG = "0199a1b2-0000-7000-8000-000000000001";
  const presence = (agentId: string) =>
    sessionMeshPresenceValidator.parse({
      agentId,
      harness: "unknown",
      workspace: {
        repository: SESSION_MESH_NO_REPOSITORY,
        revision: SESSION_MESH_NO_REPOSITORY,
      },
    });

  it("refuses another user's person ID and writes nothing", async () => {
    const result = await sessionMeshService.upsertPresence({
      organizationId: ORG,
      userId: USER,
      presence: presence(
        sessionMeshPersonAgentId({ userId: PEER_USER, computeTargetId: "m-1" })
      ),
    });
    expect(result).toEqual({ ok: false, error: Status.Forbidden });
    expect(db.sessionMeshPresence.findFirst).not.toHaveBeenCalled();
    expect(db.sessionMeshPresence.createMany).not.toHaveBeenCalled();
    expect(db.sessionMeshPresence.updateMany).not.toHaveBeenCalled();
  });

  it("registers the caller's own person ID", async () => {
    db.sessionMeshPresence.updateMany.mockResolvedValue({ count: 1 });
    db.sessionMeshPresence.findFirstOrThrow.mockResolvedValue({ id: "p-1" });
    const agentId = sessionMeshPersonAgentId({
      userId: USER,
      computeTargetId: "m-1",
    });
    const result = await sessionMeshService.upsertPresence({
      organizationId: ORG,
      userId: USER,
      presence: presence(agentId),
    });
    expect(result).toEqual({ ok: true, value: { id: "p-1" } });
    expect(db.sessionMeshPresence.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: ORG, agentId, userId: USER },
      })
    );
  });
});
