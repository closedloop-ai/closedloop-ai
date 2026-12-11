import { SessionMeshPublishOrigin } from "@repo/api/src/types/session-mesh";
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

const SHARED = { paths: ["src/a.ts"] };

function member(
  agentId: string,
  sessionId: string,
  fields: { paths?: unknown; symbols?: unknown; branch?: string } = {},
  userId = PEER_USER
) {
  return {
    ...peer(
      agentId,
      {
        paths: fields.paths,
        symbols: fields.symbols,
        lineage: {
          sessionId,
          ...(fields.branch ? { branch: fields.branch } : {}),
        },
      },
      userId
    ),
    harness: "claude",
  };
}

function recipients(): string[] {
  return deliveryRows().map(
    (row: { recipientAgentId: string }) => row.recipientAgentId
  );
}

describe("sessionMeshService.publish, one recipient per session family (ISS-14107 AC-34)", () => {
  it("delivers a relevance-routed message once, to the parent, when the parent and two of its subagents all overlap", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:sub-1", "s1", SHARED),
      member("claude:s1", "s1", SHARED),
      member("claude:sub-2", "s1", SHARED),
    ]);

    await publish();

    expect(recipients()).toEqual(["claude:s1"]);
  });

  it("delivers to the parent, naming the subagent whose work overlapped, when only a subagent overlaps", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:s1", "s1"),
      member("claude:sub-1", "s1", SHARED),
    ]);

    await publish();

    expect(deliveryRows()).toHaveLength(1);
    expect(deliveryRows()[0]).toMatchObject({
      recipientAgentId: "claude:s1",
      relevance: {
        rank: "overlap",
        pathOverlapCount: 1,
        familyAgentId: "claude:sub-1",
      },
    });
  });

  it("keeps the parent's own evidence, with no family member named, when the parent's evidence ranks at least as high", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:sub-1", "s1", { branch: "feat/x" }),
      member("claude:s1", "s1", SHARED),
    ]);

    await publish(
      message({
        lineage: { artifactIds: [], blocksArtifactIds: [], branch: "feat/x" },
      })
    );

    expect(deliveryRows()).toHaveLength(1);
    expect(deliveryRows()[0].relevance).toMatchObject({ rank: "overlap" });
    expect(deliveryRows()[0].relevance).not.toHaveProperty("familyAgentId");
  });

  it("delivers nothing to a family none of whose members is relevant", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:s1", "s1"),
      member("claude:sub-1", "s1"),
    ]);

    await publish();

    expect(db.sessionMeshDelivery.createMany).not.toHaveBeenCalled();
  });

  it("still delivers to a subagent whose parent is not among the live candidates", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:sub-1", "s1", SHARED),
      member("claude:sub-2", "s1", SHARED),
    ]);

    await publish();

    expect(recipients()).toEqual(["claude:sub-1", "claude:sub-2"]);
  });

  it("keeps two families apart: one row per parent, and a session id shared by two users is two families", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:s1", "s1", SHARED),
      member("claude:sub-1", "s1", SHARED),
      member("claude:s2", "s2", SHARED),
      member("claude:sub-2", "s2", SHARED),
      member(
        "claude:sub-3",
        "s1",
        SHARED,
        "0199a1b2-0000-7000-8000-000000000009"
      ),
    ]);

    await publish();

    expect(recipients()).toEqual(["claude:s1", "claude:s2", "claude:sub-3"]);
  });

  it("delivers a message that names a subagent to that subagent, not to its parent", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:sub-1", "s1", SHARED),
    ]);

    await publish(message({ recipientAgentIds: ["claude:sub-1"] }));

    expect(recipients()).toEqual(["claude:sub-1"]);
  });

  it("applies the same-user rule to the family as a whole: an automatic claim reaches the author's own other session once, through its subagent's overlap, and an automatic discovery does not", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:mine", "mine", {}, USER),
      member("claude:mine-sub", "mine", SHARED, USER),
    ]);

    await publish(message({ kind: "claim" }));
    const afterClaim = recipients();
    db.sessionMeshDelivery.createMany.mockClear();
    await publish(message({ kind: "discovery" }));

    expect(afterClaim).toEqual(["claude:mine"]);
    expect(db.sessionMeshDelivery.createMany).not.toHaveBeenCalled();
  });

  it("holds the parent's row when the parent's user asked for a digest", async () => {
    arrangeFreshPublish();
    db.sessionMeshSubscription.findMany.mockResolvedValue([
      { userId: PEER_USER, muted: false, digestOnly: true },
    ]);
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:s1", "s1"),
      member("claude:sub-1", "s1", SHARED),
    ]);

    await publish();

    expect(deliveryRows()).toMatchObject([
      { recipientAgentId: "claude:s1", status: "held" },
    ]);
  });
});

describe("sessionMeshService.publish, the author's own session family (ISS-14107, ISS-12981 problem 2)", () => {
  function authoredBy(agentId: string) {
    arrangeFreshPublish();
    db.sessionMeshPresence.findFirst.mockResolvedValue({
      id: "author",
      agentId,
      userId: USER,
      harness: "claude",
      lineage: { sessionId: "mine" },
    });
  }
  const command = (overrides: object = {}) =>
    message({
      authorAgentId: "claude:mine",
      origin: SessionMeshPublishOrigin.Command,
      ...overrides,
    });

  it("gives the author's own subagents no row for a relevance-routed message, deliberate or automatic, and still reaches another session of the same user", async () => {
    authoredBy("claude:mine");
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:mine-sub-1", "mine", SHARED, USER),
      member("claude:mine-sub-2", "mine", SHARED, USER),
      member("claude:my-other-session", "other", SHARED, USER),
    ]);

    await publish(command());
    const deliberate = recipients();
    db.sessionMeshDelivery.createMany.mockClear();
    await publish(command({ kind: "claim", origin: undefined }));

    expect(deliberate).toEqual(["claude:my-other-session"]);
    expect(recipients()).toEqual(["claude:my-other-session"]);
  });

  it("gives the author's parent and sibling no row when the author is a subagent", async () => {
    authoredBy("claude:mine-sub-1");
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:mine", "mine", SHARED, USER),
      member("claude:mine-sub-2", "mine", SHARED, USER),
      member("claude:my-other-session", "other", SHARED, USER),
    ]);

    await publish(command({ authorAgentId: "claude:mine-sub-1" }));

    expect(recipients()).toEqual(["claude:my-other-session"]);
  });

  it("still delivers a message that names a member of the author's own family", async () => {
    authoredBy("claude:mine");
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:mine-sub-1", "mine", {}, USER),
    ]);

    await publish(command({ recipientAgentIds: ["claude:mine-sub-1"] }));

    expect(recipients()).toEqual(["claude:mine-sub-1"]);
  });

  it("does not mistake another user's session with the same session id for the author's family", async () => {
    authoredBy("claude:mine");
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:theirs", "mine", SHARED),
    ]);

    await publish(command());

    expect(recipients()).toEqual(["claude:theirs"]);
  });
});
