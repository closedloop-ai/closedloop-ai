import { Status } from "@repo/api/src/types/result";
import {
  SESSION_MESH_PRESENCE_WRITE_FAILED_CODE,
  type SessionMeshPresenceInput,
  sessionMeshPresenceValidator,
} from "@repo/api/src/types/session-mesh";
import { withDb } from "@repo/database";
import { log } from "@repo/observability/log";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type MeshDb,
  meshDbState,
  resetMeshDb,
} from "@/__tests__/support/session-mesh/session-mesh-db.test-helpers";
import {
  SESSION_MESH_PRESENCE_LABEL_DROPPED_EVENT,
  sessionMeshDroppedLabelThrottle,
} from "./presence-label-telemetry";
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
const OTHER_ORG = "0199a1b2-0000-7000-8000-000000000003";

let db: MeshDb;

function presenceInput(): SessionMeshPresenceInput {
  return {
    agentId: "agent-1",
    workspace: {
      repository: "closedloop/app",
      revision: "rev-1",
      dirtyStateHash: "dirty",
      configurationHash: "config",
      paths: ["src/a.ts"],
      symbols: ["fnA"],
    },
    harness: "claude",
    capabilities: ["poll_inbox"],
    lineage: { artifactIds: [], blocksArtifactIds: [], sessionId: "s-1" },
    context: {
      artifactRefs: [],
      sensitivity: "normal",
      password: "hunter2",
    } as SessionMeshPresenceInput["context"],
    expiresInSeconds: 90,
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

describe("sessionMeshService.upsertPresence", () => {
  const ownedWhere = { organizationId: ORG, agentId: "agent-1", userId: USER };

  it("updates an owned presence in place without creating a row", async () => {
    db.sessionMeshPresence.updateMany.mockResolvedValue({ count: 1 });
    db.sessionMeshPresence.findFirstOrThrow.mockResolvedValue({ id: "p-1" });

    const result = await sessionMeshService.upsertPresence({
      organizationId: ORG,
      userId: USER,
      presence: presenceInput(),
    });

    expect(result).toEqual({ ok: true, value: { id: "p-1" } });
    expect(meshDbState.calls).toEqual([{ kind: "tx", options: undefined }]);
    expect(db.sessionMeshPresence.createMany).not.toHaveBeenCalled();
    expect(db.sessionMeshPresence.updateMany).toHaveBeenCalledExactlyOnceWith({
      where: ownedWhere,
      data: {
        organizationId: ORG,
        userId: USER,
        agentId: "agent-1",
        label: null,
        repository: "closedloop/app",
        revision: "rev-1",
        dirtyStateHash: "dirty",
        configurationHash: "config",
        harness: "claude",
        capabilities: ["poll_inbox"],
        lineage: { artifactIds: [], blocksArtifactIds: [], sessionId: "s-1" },
        context: { artifactRefs: [], sensitivity: "normal" },
        paths: ["src/a.ts"],
        symbols: ["fnA"],
        expiresAt: new Date(NOW.getTime() + 90_000),
      },
    });
    expect(db.sessionMeshPresence.findFirstOrThrow).toHaveBeenCalledWith({
      where: ownedWhere,
    });
    expect(db.sessionMeshMetricEvent.create).toHaveBeenCalledWith({
      data: {
        organizationId: ORG,
        userId: USER,
        agentId: "agent-1",
        eventType: "presence_heartbeat",
      },
      select: { id: true },
    });
  });

  it("AC-2 stores a presence's label on update and on create, and stores none once the session sends none", async () => {
    db.sessionMeshPresence.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValue({ count: 1 });
    db.sessionMeshPresence.findFirstOrThrow.mockResolvedValue({ id: "p-1" });
    const write = (presence: SessionMeshPresenceInput) =>
      sessionMeshService.upsertPresence({
        organizationId: ORG,
        userId: USER,
        presence,
      });

    await write({ ...presenceInput(), label: "fleet-orchestrator" });
    await write(presenceInput());

    expect(
      db.sessionMeshPresence.createMany.mock.calls.map(
        ([args]) => args.data.label
      )
    ).toEqual(["fleet-orchestrator"]);
    expect(
      db.sessionMeshPresence.updateMany.mock.calls.map(
        ([args]) => args.data.label
      )
    ).toEqual(["fleet-orchestrator", "fleet-orchestrator", null]);
  });

  it("AC-2 keeps two sessions' labels apart: each write carries its own agent's label", async () => {
    db.sessionMeshPresence.updateMany.mockResolvedValue({ count: 1 });
    db.sessionMeshPresence.findFirstOrThrow.mockResolvedValue({ id: "p-1" });

    for (const [agentId, label] of [
      ["agent-1", "fleet-orchestrator"],
      ["agent-2", "ox-13467"],
    ]) {
      await sessionMeshService.upsertPresence({
        organizationId: ORG,
        userId: USER,
        presence: { ...presenceInput(), agentId, label },
      });
    }

    expect(
      db.sessionMeshPresence.updateMany.mock.calls.map(([args]) => [
        args.where.agentId,
        args.data.label,
      ])
    ).toEqual([
      ["agent-1", "fleet-orchestrator"],
      ["agent-2", "ox-13467"],
    ]);
  });

  it("AC-4 stores a label holding a credential redacted, like every other peer text", async () => {
    db.sessionMeshPresence.updateMany.mockResolvedValue({ count: 1 });
    db.sessionMeshPresence.findFirstOrThrow.mockResolvedValue({ id: "p-1" });
    const secret = "sk_live_0123456789abcdef0123456789abcdef";

    await sessionMeshService.upsertPresence({
      organizationId: ORG,
      userId: USER,
      presence: { ...presenceInput(), label: `deploy ${secret}` },
    });

    const stored: string =
      db.sessionMeshPresence.updateMany.mock.calls[0]?.[0].data.label;
    expect(stored.startsWith("deploy ")).toBe(true);
    expect(stored).not.toContain(secret);
  });

  it("AC-1 writes a heartbeat whose only change is the label, and skips one that repeats it", async () => {
    const input = { ...presenceInput(), label: "after" };
    db.sessionMeshPresence.updateMany.mockResolvedValue({ count: 1 });
    db.sessionMeshPresence.findFirstOrThrow.mockResolvedValue({ id: "p-1" });
    const write = () =>
      sessionMeshService.upsertPresence({
        organizationId: ORG,
        userId: USER,
        presence: input,
      });

    db.sessionMeshPresence.findFirst.mockResolvedValue(storedRow("after"));
    await write();
    expect(db.sessionMeshPresence.updateMany).not.toHaveBeenCalled();

    db.sessionMeshPresence.findFirst.mockResolvedValue(storedRow("before"));
    await write();
    db.sessionMeshPresence.findFirst.mockResolvedValue(storedRow(null));
    await write();
    expect(
      db.sessionMeshPresence.updateMany.mock.calls.map(
        ([args]) => args.data.label
      )
    ).toEqual(["after", "after"]);
  });

  describe("a label the API cannot use (ISS-14377 AC-4)", () => {
    const dropped = () =>
      vi
        .mocked(log.error)
        .mock.calls.filter(
          ([message]) => message === SESSION_MESH_PRESENCE_LABEL_DROPPED_EVENT
        );
    const read = (label: unknown) =>
      sessionMeshPresenceValidator.parse({
        ...presenceInput(),
        context: { artifactRefs: [], sensitivity: "normal" },
        label,
      });
    const write = (label: unknown) =>
      sessionMeshService.upsertPresence({
        organizationId: ORG,
        userId: USER,
        presence: read(label),
      });

    beforeEach(() => {
      vi.spyOn(log, "error").mockImplementation(() => undefined);
      sessionMeshDroppedLabelThrottle.clear();
      db.sessionMeshPresence.updateMany.mockResolvedValue({ count: 1 });
      db.sessionMeshPresence.findFirstOrThrow.mockResolvedValue({ id: "p-1" });
    });

    it.each([
      ["a control character", "fleet\u0007"],
      ["a bidi override", "fleet\u202eorchestrator"],
      ["a bidi isolate", "\u2066fleet\u2069"],
      ["a line separator", "fleet\u2028orchestrator"],
      ["a paragraph separator", "fleet\u2029orchestrator"],
      ["more than 200 characters", "a".repeat(201)],
      ["only spaces", "   "],
      ["a value that is not text", 42],
    ])(
      "stores the presence with no label and succeeds when its label has %s, and logs the drop once without the value",
      async (_name, label) => {
        db.sessionMeshPresence.findFirst.mockResolvedValue(null);

        const result = await write(label);

        expect(result).toEqual({ ok: true, value: { id: "p-1" } });
        expect(
          db.sessionMeshPresence.updateMany.mock.calls.map(
            ([args]) => args.data.label
          )
        ).toEqual([null]);
        expect(dropped()).toEqual([
          [
            SESSION_MESH_PRESENCE_LABEL_DROPPED_EVENT,
            {
              agentId: "agent-1",
              agentCount: 1,
              organizationId: ORG,
              occurrences: 1,
            },
          ],
        ]);
      }
    );

    it("stores a usable label and logs no drop", async () => {
      db.sessionMeshPresence.findFirst.mockResolvedValue(null);

      await write("fleet-orchestrator");

      expect(
        db.sessionMeshPresence.updateMany.mock.calls.map(
          ([args]) => args.data.label
        )
      ).toEqual(["fleet-orchestrator"]);
      expect(dropped()).toEqual([]);
    });

    it("clears a stored label when a later heartbeat carries an unusable one, so no stale name is shown and no bad value is stored", async () => {
      db.sessionMeshPresence.findFirst.mockResolvedValue(storedRow("before"));

      await write("after\u202e");

      expect(
        db.sessionMeshPresence.updateMany.mock.calls.map(
          ([args]) => args.data.label
        )
      ).toEqual([null]);
      expect(dropped()).toHaveLength(1);
    });

    it("reports one event for a whole batch, however many of its presences drop a label and however often one agent alternates a usable and an unusable one", async () => {
      db.sessionMeshPresence.findFirst.mockResolvedValue(null);
      const one = { agentId: "agent-1", workspace: presenceInput().workspace };
      const two = { ...one, agentId: "agent-2" };

      const { results } = await sessionMeshService.upsertPresenceBatch({
        organizationId: ORG,
        userId: USER,
        presences: [
          { ...one, label: "bad\u202e" },
          { ...one, label: "good" },
          { ...one, label: "bad\u202e" },
          { ...one, label: "good" },
          { ...one, label: 42 },
          { ...two, label: "   " },
        ],
      });

      expect(results.map((result) => result.ok)).toEqual([
        true,
        true,
        true,
        true,
        true,
        true,
      ]);
      expect(dropped()).toEqual([
        [
          SESSION_MESH_PRESENCE_LABEL_DROPPED_EVENT,
          {
            agentId: "agent-1",
            agentCount: 2,
            organizationId: ORG,
            occurrences: 1,
          },
        ],
      ]);
    });

    it("reports one dropped-label event per organization in a window: a second organization still reports while the first is suppressed", async () => {
      db.sessionMeshPresence.findFirst.mockResolvedValue(storedRow("before"));
      const writeFor = (organizationId: string, label: unknown) =>
        sessionMeshService.upsertPresence({
          organizationId,
          userId: USER,
          presence: read(label),
        });

      await writeFor(ORG, "bad\u202e");
      await writeFor(ORG, "bad\u202e");
      await writeFor(OTHER_ORG, 42);
      await writeFor(ORG, "   ");
      await writeFor(OTHER_ORG, "bad\u202e");

      expect(dropped().map(([, fields]) => fields)).toEqual([
        {
          agentId: "agent-1",
          agentCount: 1,
          organizationId: ORG,
          occurrences: 1,
        },
        {
          agentId: "agent-1",
          agentCount: 1,
          organizationId: OTHER_ORG,
          occurrences: 1,
        },
      ]);
    });

    it("reports no dropped label, and refuses the write as before, when the stored row carrying a label belongs to another user", async () => {
      db.sessionMeshPresence.findFirst.mockResolvedValue({
        ...storedRow("their name"),
        userId: "0199a1b2-0000-7000-8000-00000000000f",
      });
      db.sessionMeshPresence.updateMany.mockResolvedValue({ count: 0 });

      const result = await write("bad\u202e");

      expect(result).toEqual({ ok: false, error: Status.Forbidden });
      expect(dropped()).toEqual([]);
    });

    it("still reports a batch's dropped label once when the batch then fails", async () => {
      db.sessionMeshPresence.findFirst.mockResolvedValue(null);
      const commitFailure = new Error("could not serialize access at commit");
      vi.spyOn(withDb, "tx").mockImplementation(async (fn) => {
        await fn(db as never);
        throw commitFailure;
      });

      await expect(
        sessionMeshService.upsertPresenceBatch(
          {
            organizationId: ORG,
            userId: USER,
            presences: [
              {
                agentId: "agent-1",
                workspace: presenceInput().workspace,
                label: "bad\u202e",
              },
            ],
          },
          vi.fn(() => Promise.resolve())
        )
      ).rejects.toBe(commitFailure);

      expect(dropped()).toHaveLength(1);
    });

    it("logs nothing for a batch that drops no label", async () => {
      db.sessionMeshPresence.findFirst.mockResolvedValue(null);

      await sessionMeshService.upsertPresenceBatch({
        organizationId: ORG,
        userId: USER,
        presences: [
          {
            agentId: "agent-1",
            workspace: presenceInput().workspace,
            label: "good",
          },
        ],
      });

      expect(dropped()).toEqual([]);
    });

    it("neither writes nor logs again while the same unusable label keeps arriving for a row that already holds none", async () => {
      db.sessionMeshPresence.findFirst.mockResolvedValue(storedRow(null));

      await write("still\u202ebad");
      await write("still\u202ebad");

      expect(db.sessionMeshPresence.updateMany).not.toHaveBeenCalled();
      expect(dropped()).toEqual([]);
    });
  });

  it("creates a missing presence and re-runs the owned conditional update", async () => {
    db.sessionMeshPresence.updateMany
      .mockResolvedValueOnce({ count: 0 })
      .mockResolvedValueOnce({ count: 1 });
    db.sessionMeshPresence.findFirstOrThrow.mockResolvedValue({ id: "p-new" });

    const result = await sessionMeshService.upsertPresence({
      organizationId: ORG,
      userId: USER,
      presence: presenceInput(),
    });

    expect(result).toEqual({ ok: true, value: { id: "p-new" } });
    const createArgs = db.sessionMeshPresence.createMany.mock.calls[0]?.[0];
    expect(createArgs).toEqual({
      skipDuplicates: true,
      data: db.sessionMeshPresence.updateMany.mock.calls[0]?.[0].data,
    });
    expect(createArgs.data).toMatchObject({
      organizationId: ORG,
      userId: USER,
      agentId: "agent-1",
    });
    expect(db.sessionMeshPresence.updateMany).toHaveBeenCalledTimes(2);
    expect(db.sessionMeshPresence.updateMany.mock.calls[1]?.[0].where).toEqual(
      ownedWhere
    );
    expect(db.sessionMeshMetricEvent.create).toHaveBeenCalledOnce();
  });

  it("refuses an agent id another member already owns", async () => {
    db.sessionMeshPresence.updateMany.mockResolvedValue({ count: 0 });

    const result = await sessionMeshService.upsertPresence({
      organizationId: ORG,
      userId: USER,
      presence: presenceInput(),
    });

    expect(result).toEqual({ ok: false, error: Status.Forbidden });
    expect(db.sessionMeshPresence.createMany).toHaveBeenCalledOnce();
    expect(db.sessionMeshPresence.findFirstOrThrow).not.toHaveBeenCalled();
    expect(db.sessionMeshMetricEvent.create).not.toHaveBeenCalled();
  });
});

describe("sessionMeshService.resolveCurrentPresence", () => {
  const select = { agentId: true, repository: true, revision: true };

  it("returns null without a query when neither identity is supplied", async () => {
    await expect(
      sessionMeshService.resolveCurrentPresence({
        organizationId: ORG,
        userId: USER,
      })
    ).resolves.toBeNull();
    expect(db.sessionMeshPresence.findFirst).not.toHaveBeenCalled();
    expect(meshDbState.calls).toEqual([]);
  });

  it("prefers the agent id over a session id", async () => {
    const row = { agentId: "agent-1", repository: "r", revision: "v" };
    db.sessionMeshPresence.findFirst.mockResolvedValue(row);

    await expect(
      sessionMeshService.resolveCurrentPresence({
        organizationId: ORG,
        userId: USER,
        agentId: "agent-1",
        sessionId: "s-1",
      })
    ).resolves.toEqual(row);
    expect(db.sessionMeshPresence.findFirst).toHaveBeenCalledWith({
      where: {
        organizationId: ORG,
        userId: USER,
        expiresAt: { gt: NOW },
        agentId: "agent-1",
      },
      select,
      orderBy: { updatedAt: "desc" },
    });
  });

  it("resolves a session id through the persisted lineage path", async () => {
    db.sessionMeshPresence.findFirst.mockResolvedValue(null);

    await expect(
      sessionMeshService.resolveCurrentPresence({
        organizationId: ORG,
        userId: USER,
        sessionId: "s-1",
      })
    ).resolves.toBeNull();
    expect(db.sessionMeshPresence.findFirst).toHaveBeenCalledWith({
      where: {
        organizationId: ORG,
        userId: USER,
        expiresAt: { gt: NOW },
        lineage: { path: ["sessionId"], equals: "s-1" },
      },
      select,
      orderBy: { updatedAt: "desc" },
    });
  });
});

describe("sessionMeshService.unregisterPresence", () => {
  it("unregisters by expiring the owned presence now", async () => {
    db.sessionMeshPresence.updateMany.mockResolvedValue({ count: 1 });
    const input = { organizationId: ORG, userId: USER, agentId: "agent-1" };

    await expect(sessionMeshService.unregisterPresence(input)).resolves.toEqual(
      { count: 1 }
    );
    expect(db.sessionMeshPresence.updateMany).toHaveBeenCalledWith({
      where: input,
      data: { expiresAt: NOW },
    });
  });
});

describe("sessionMeshService.roster", () => {
  it("roster returns only the agents of the first page", async () => {
    db.sessionMeshPresence.findMany.mockResolvedValue([
      { agentId: "a", context: {} },
    ]);

    await expect(
      sessionMeshService.roster(ORG, { repository: "r" })
    ).resolves.toEqual([{ agentId: "a", context: {} }]);
    expect(db.sessionMeshPresence.findMany.mock.calls[0]?.[0].where).toEqual({
      organizationId: ORG,
      expiresAt: { gt: NOW },
      repository: "r",
    });
  });
});

describe("sessionMeshService.upsertPresenceBatch", () => {
  it("writes each presence through the caller's own upsert, and answers a row whose write throws by itself", async () => {
    db.sessionMeshPresence.findFirst.mockResolvedValue(null);
    db.sessionMeshPresence.updateMany.mockImplementation(
      (args: { where: { agentId: string } }) =>
        args.where.agentId === "agent-broken"
          ? Promise.reject(new Error("lock timeout"))
          : Promise.resolve({ count: 1 })
    );
    db.sessionMeshPresence.findFirstOrThrow.mockResolvedValue({ id: "p-1" });

    const recordWrite = vi.fn();

    const { results } = await sessionMeshService.upsertPresenceBatch(
      {
        organizationId: ORG,
        userId: USER,
        presences: [
          presenceInput(),
          { ...presenceInput(), agentId: "agent-broken" },
        ],
      },
      recordWrite
    );

    expect(results).toEqual([
      { agentId: "agent-1", ok: true },
      {
        agentId: "agent-broken",
        ok: false,
        code: SESSION_MESH_PRESENCE_WRITE_FAILED_CODE,
      },
    ]);
    expect(
      db.sessionMeshPresence.updateMany.mock.calls.map(([args]) => args.where)
    ).toEqual([
      { organizationId: ORG, agentId: "agent-1", userId: USER },
      { organizationId: ORG, agentId: "agent-broken", userId: USER },
    ]);
    expect(recordWrite).toHaveBeenCalledTimes(1);
  });

  it("fails the whole batch, as before the batch answered per session, when a write's transaction fails after its receipt was recorded", async () => {
    db.sessionMeshPresence.findFirst.mockResolvedValue(null);
    db.sessionMeshPresence.updateMany.mockResolvedValue({ count: 1 });
    db.sessionMeshPresence.findFirstOrThrow.mockResolvedValue({ id: "p-1" });
    const commitFailure = new Error("could not serialize access at commit");
    vi.spyOn(withDb, "tx").mockImplementation(async (fn) => {
      await fn(db as never);
      throw commitFailure;
    });
    const recordWrite = vi.fn(() => Promise.resolve());

    await expect(
      sessionMeshService.upsertPresenceBatch(
        { organizationId: ORG, userId: USER, presences: [presenceInput()] },
        recordWrite
      )
    ).rejects.toBe(commitFailure);
    expect(recordWrite).toHaveBeenCalledTimes(1);
  });
});

function storedRow(label: string | null) {
  return {
    id: "p-1",
    userId: USER,
    label,
    repository: "closedloop/app",
    revision: "rev-1",
    dirtyStateHash: "dirty",
    configurationHash: "config",
    harness: "claude",
    capabilities: ["poll_inbox"],
    lineage: { artifactIds: [], blocksArtifactIds: [], sessionId: "s-1" },
    context: { artifactRefs: [], sensitivity: "normal" },
    paths: ["src/a.ts"],
    symbols: ["fnA"],
    expiresAt: new Date(NOW.getTime() + 90_000),
  };
}
