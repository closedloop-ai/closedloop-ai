import { Status } from "@repo/api/src/types/result";
import {
  SESSION_MESH_NO_REPOSITORY,
  SessionMeshPublishOrigin,
  SessionMeshRecipientOutcome,
} from "@repo/api/src/types/session-mesh";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  arrangeFreshPublish,
  arrangeReplay,
  deliveryRows,
  message,
  NOW,
  ORG,
  PEER_USER,
  peer,
  publish,
  storedMessage,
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

describe("sessionMeshService.publish routing rulings (ISS-14107)", () => {
  const SHARED = { paths: ["src/a.ts"] };

  it("AC-22 writes rows for the named recipients only, and none for a relevant bystander the query might return", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      peer("named-peer"),
      peer("bystander-same-file", SHARED),
    ]);

    await publish(message({ recipientAgentIds: ["named-peer"] }));

    expect(
      deliveryRows().map(
        (row: { recipientAgentId: string }) => row.recipientAgentId
      )
    ).toEqual(["named-peer"]);
  });

  it("AC-23 does not deliver an automatic publication to the author's own other sessions, and still delivers it to another user's", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      peer("my-other-session", { lineage: { branch: "feat/x" } }, USER),
      peer("their-session", { lineage: { branch: "feat/x" } }),
    ]);

    await publish(
      message({
        kind: "work_started",
        workspace: {
          repository: "closedloop/app",
          revision: "rev-1",
          paths: [],
          symbols: [],
        },
        lineage: { artifactIds: [], blocksArtifactIds: [], branch: "feat/x" },
      })
    );

    expect(
      deliveryRows().map(
        (row: { recipientAgentId: string }) => row.recipientAgentId
      )
    ).toEqual(["their-session"]);
  });

  it("AC-23 delivers an automatic claim to the author's own other session only when their paths overlap", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      peer("mine-same-file", SHARED, USER),
      peer("mine-same-branch-only", { lineage: { branch: "feat/x" } }, USER),
    ]);

    await publish(
      message({
        kind: "claim",
        lineage: { artifactIds: [], blocksArtifactIds: [], branch: "feat/x" },
      })
    );

    expect(
      deliveryRows().map(
        (row: { recipientAgentId: string }) => row.recipientAgentId
      )
    ).toEqual(["mine-same-file"]);
  });

  it("AC-23 delivers an automatic claim to the author's own other session when only their symbols overlap", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      peer("mine-same-symbol", { paths: ["src/b.ts"], symbols: ["fnA"] }, USER),
      peer(
        "mine-other-symbol",
        { paths: ["src/b.ts"], symbols: ["fnB"] },
        USER
      ),
    ]);

    await publish(message({ kind: "claim" }));

    expect(
      deliveryRows().map(
        (row: { recipientAgentId: string }) => row.recipientAgentId
      )
    ).toEqual(["mine-same-symbol"]);
  });

  it("AC-23 does not deliver a mirrored native message, which is not a claim, to the author's own session even on a path overlap", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      peer("mine-same-file", SHARED, USER),
    ]);

    await publish(message({ kind: "discovery" }));

    expect(db.sessionMeshDelivery.createMany).not.toHaveBeenCalled();
  });

  it.each([
    ["command", true, ["mine-same-file"]],
    ["command", undefined, ["mine-same-file"]],
    ["automatic", true, []],
    ["automatic", undefined, []],
    [undefined, true, []],
    [undefined, undefined, []],
  ] as const)(
    "AC-24 with origin %s and strictReplay %s, a relevance-routed publish reaches the author's own other session only when the origin is command",
    async (origin, strictReplay, expected) => {
      arrangeFreshPublish();
      db.sessionMeshPresence.findMany.mockResolvedValue([
        peer("mine-same-file", SHARED, USER),
      ]);

      await publish(
        message({
          kind: "discovery",
          ...(origin ? { origin } : {}),
          ...(strictReplay ? { strictReplay } : {}),
        })
      );

      expect(
        deliveryRows().map(
          (row: { recipientAgentId: string }) => row.recipientAgentId
        )
      ).toEqual(expected);
    }
  );

  it.each([
    ["command", true, Status.Conflict],
    ["automatic", true, Status.Conflict],
    [undefined, true, Status.Conflict],
    ["command", undefined, "replay"],
    ["automatic", undefined, "replay"],
    [undefined, undefined, "replay"],
  ] as const)(
    "AC-14 with origin %s and strictReplay %s, a reused key with a different body is decided by strictReplay alone",
    async (origin, strictReplay, expected) => {
      arrangeReplay(storedMessage());

      const result = await publish(
        message({
          summary: "reworded",
          ...(origin ? { origin } : {}),
          ...(strictReplay ? { strictReplay } : {}),
        })
      );

      expect(result.ok ? "replay" : result.error).toBe(expected);
    }
  );

  it("AC-28 gives a message that names recipients 24 hours and one that names none 1 hour, when the sender gives no lifetime", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([]);

    await publish(
      message({ expiresInSeconds: undefined, recipientAgentIds: ["peer-x"] })
    );
    await publish(message({ expiresInSeconds: undefined }));

    expect(
      db.sessionMeshMessage.createMany.mock.calls.map(
        (call) => call[0].data.expiresAt
      )
    ).toEqual([
      new Date("2026-09-26T12:00:00.000Z"),
      new Date("2026-09-25T13:00:00.000Z"),
    ]);
  });

  it("AC-28 keeps the lifetime a sender gives, which is what a Desktop older than the default sends", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([]);

    await publish(
      message({ expiresInSeconds: 3600, recipientAgentIds: ["peer-x"] })
    );

    expect(
      db.sessionMeshMessage.createMany.mock.calls[0]?.[0].data.expiresAt
    ).toEqual(new Date("2026-09-25T13:00:00.000Z"));
  });

  it("AC-30 routes nothing by relevance from a session outside a repository, and still delivers by name to and from it", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([]);
    const unversioned = {
      repository: SESSION_MESH_NO_REPOSITORY,
      revision: SESSION_MESH_NO_REPOSITORY,
      paths: [],
      symbols: [],
    };

    await publish(message({ workspace: unversioned }));
    await publish(
      message({ workspace: unversioned, recipientAgentIds: ["peer-x"] })
    );

    expect(
      db.sessionMeshPresence.findMany.mock.calls.map((call) => call[0].where)
    ).toEqual([
      {
        organizationId: ORG,
        repository: { in: [] },
        expiresAt: { gt: NOW },
        agentId: { not: "author-agent" },
      },
      {
        organizationId: ORG,
        AND: [
          { agentId: { in: ["peer-x"] } },
          { agentId: { not: "author-agent" } },
        ],
      },
    ]);
  });

  it("AC-24 delivers a message addressed by name to the author's own other session", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      peer("my-other-laptop", {}, USER),
    ]);

    const result = await publish(
      message({ kind: "request", recipientAgentIds: ["my-other-laptop"] })
    );

    expect(result).toMatchObject({
      ok: true,
      value: {
        deliveries: 1,
        recipients: [
          {
            agentId: "my-other-laptop",
            outcome: SessionMeshRecipientOutcome.Queued,
          },
        ],
      },
    });
  });

  it("AC-24 delivers a reply addressed by name to the author's own other session", async () => {
    arrangeFreshPublish();
    db.sessionMeshDelivery.findFirst.mockResolvedValue({ id: "d-received" });
    db.sessionMeshPresence.findMany.mockResolvedValue([
      peer("my-other-laptop", {}, USER),
    ]);

    const result = await publish(
      message({
        kind: "reply",
        replyToMessageId: "0199a1b2-0000-7000-8000-0000000000ee",
        recipientAgentIds: ["my-other-laptop"],
        origin: SessionMeshPublishOrigin.Command,
      })
    );

    expect(result).toMatchObject({
      ok: true,
      value: {
        deliveries: 1,
        recipients: [
          {
            agentId: "my-other-laptop",
            outcome: SessionMeshRecipientOutcome.Queued,
          },
        ],
      },
    });
    expect(
      deliveryRows().map(
        (row: { recipientAgentId: string; recipientUserId: string }) => [
          row.recipientAgentId,
          row.recipientUserId,
        ]
      )
    ).toEqual([["my-other-laptop", USER]]);
  });

  it("AC-26 still withholds a relevance-routed message from a user who muted the sender's repository", async () => {
    arrangeFreshPublish();
    db.sessionMeshSubscription.findMany.mockResolvedValue([
      { userId: PEER_USER, muted: true, digestOnly: false },
    ]);
    db.sessionMeshPresence.findMany.mockResolvedValue([
      peer("muted-relevant", SHARED),
    ]);

    await publish();

    expect(db.sessionMeshDelivery.createMany).not.toHaveBeenCalled();
  });

  it.each([
    [
      "the branch both report as the default",
      { branch: "trunk", defaultBranch: "trunk" },
      { branch: "trunk", defaultBranch: "trunk" },
      [],
    ],
    [
      "the default one side reported and the other, older, did not",
      { branch: "trunk", defaultBranch: "trunk" },
      { branch: "trunk" },
      [],
    ],
    [
      "main when neither reported a default",
      { branch: "main" },
      { branch: "main" },
      [],
    ],
    [
      "master when neither reported a default",
      { branch: "master" },
      { branch: "master" },
      [],
    ],
    [
      "a feature branch",
      { branch: "feat/x", defaultBranch: "main" },
      { branch: "feat/x", defaultBranch: "main" },
      ["same-branch-peer"],
    ],
    [
      "a branch named main in a repository whose default is develop",
      { branch: "main", defaultBranch: "develop" },
      { branch: "main", defaultBranch: "develop" },
      ["same-branch-peer"],
    ],
  ])(
    "AC-27 two sessions sharing only %s",
    async (_name, mine, theirs, expected) => {
      arrangeFreshPublish();
      db.sessionMeshPresence.findMany.mockResolvedValue([
        peer("same-branch-peer", { lineage: theirs }),
      ]);

      await publish(
        message({
          workspace: {
            repository: "closedloop/app",
            revision: "rev-1",
            paths: [],
            symbols: [],
          },
          lineage: { artifactIds: [], blocksArtifactIds: [], ...mine },
        })
      );

      expect(
        deliveryRows().map(
          (row: { recipientAgentId: string }) => row.recipientAgentId
        )
      ).toEqual(expected);
    }
  );

  it("AC-27 still routes by a shared file between two sessions on the default branch", async () => {
    arrangeFreshPublish();
    db.sessionMeshPresence.findMany.mockResolvedValue([
      peer("same-file-on-main", { ...SHARED, lineage: { branch: "main" } }),
    ]);

    await publish(
      message({
        lineage: { artifactIds: [], blocksArtifactIds: [], branch: "main" },
      })
    );

    expect(deliveryRows()).toHaveLength(1);
    expect(deliveryRows()[0].relevance).toMatchObject({
      rank: "overlap",
      sameBranch: false,
    });
  });
});
