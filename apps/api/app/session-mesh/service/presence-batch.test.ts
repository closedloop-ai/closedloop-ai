import { Status } from "@repo/api/src/types/result";
import {
  SESSION_MESH_PRESENCE_UNREADABLE_CODE,
  SESSION_MESH_PRESENCE_WRITE_FAILED_CODE,
  SessionMeshForbiddenCode,
  type SessionMeshPresenceInput,
} from "@repo/api/src/types/session-mesh";
import { log } from "@repo/observability/log";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { writePresenceBatch } from "./presence-batch";

const mocks = vi.hoisted(() => ({ readPendingWakes: vi.fn() }));
vi.mock("./wake", () => ({ readPendingWakes: mocks.readPendingWakes }));

const ORG = "0199a1b2-0000-7000-8000-000000000001";
const USER = "0199a1b2-0000-7000-8000-000000000002";

function presence(agentId: string, context: Record<string, unknown> = {}) {
  return {
    agentId,
    harness: "claude",
    workspace: { repository: "github.com/org/repo", revision: "sha-1" },
    context,
  };
}

function write(
  presences: unknown[],
  upsert: (presence: SessionMeshPresenceInput) => Promise<{ ok: boolean }>
) {
  return writePresenceBatch(
    { organizationId: ORG, userId: USER, presences },
    upsert
  );
}

const writeAll = (input: SessionMeshPresenceInput) =>
  Promise.resolve(
    input.agentId === "claude:not-mine"
      ? { ok: false, error: Status.Forbidden }
      : { ok: true }
  );

beforeEach(() => {
  mocks.readPendingWakes.mockResolvedValue([]);
});

describe("writePresenceBatch", () => {
  it("writes each presence and answers for each one, a refused one not refusing the rest", async () => {
    const upsert = vi.fn(writeAll);

    const { results } = await write(
      [presence("claude:a"), presence("claude:not-mine"), presence("claude:b")],
      upsert
    );

    expect(results).toEqual([
      { agentId: "claude:a", ok: true },
      {
        agentId: "claude:not-mine",
        ok: false,
        code: SessionMeshForbiddenCode.AgentForbidden,
      },
      { agentId: "claude:b", ok: true },
    ]);
    expect(upsert.mock.calls.map(([input]) => input.agentId)).toEqual([
      "claude:a",
      "claude:not-mine",
      "claude:b",
    ]);
  });

  it("answers a write that throws for that presence alone, and still writes and answers the others", async () => {
    const upsert = vi.fn((input: SessionMeshPresenceInput) =>
      input.agentId === "claude:broken"
        ? Promise.reject(new Error("lock timeout on this row"))
        : writeAll(input)
    );

    const { results } = await write(
      [
        presence("claude:a"),
        presence("claude:broken", { wakeable: true }),
        presence("claude:b", { wakeable: true }),
      ],
      upsert
    );

    expect(results).toEqual([
      { agentId: "claude:a", ok: true },
      {
        agentId: "claude:broken",
        ok: false,
        code: SESSION_MESH_PRESENCE_WRITE_FAILED_CODE,
      },
      { agentId: "claude:b", ok: true },
    ]);
    expect(mocks.readPendingWakes).toHaveBeenCalledWith({
      organizationId: ORG,
      userId: USER,
      agentIds: ["claude:b"],
    });
  });

  it("refuses by itself a presence this build cannot read, such as a newer Desktop's harness name, and still writes the others", async () => {
    const upsert = vi.fn(writeAll);

    const { results } = await write(
      [
        presence("claude:a"),
        { ...presence("gemini:new"), harness: "gemini" },
        { agentId: "claude:no-workspace" },
        { harness: "claude" },
        presence("claude:b"),
      ],
      upsert
    );

    expect(results).toEqual([
      { agentId: "claude:a", ok: true },
      {
        agentId: "gemini:new",
        ok: false,
        code: SESSION_MESH_PRESENCE_UNREADABLE_CODE,
      },
      {
        agentId: "claude:no-workspace",
        ok: false,
        code: SESSION_MESH_PRESENCE_UNREADABLE_CODE,
      },
      { agentId: "claude:b", ok: true },
    ]);
    expect(upsert.mock.calls.map(([input]) => input.agentId)).toEqual([
      "claude:a",
      "claude:b",
    ]);
  });

  it("reads the pending wakes of the sessions that were written and say they can be woken, and of no other", async () => {
    mocks.readPendingWakes.mockResolvedValue([
      { agentId: "claude:idle", messageIds: ["m-1"] },
    ]);

    const { wakes } = await write(
      [
        presence("claude:idle", { wakeable: true }),
        presence("claude:busy"),
        presence("claude:not-mine", { wakeable: true }),
      ],
      writeAll
    );

    expect(mocks.readPendingWakes).toHaveBeenCalledWith({
      organizationId: ORG,
      userId: USER,
      agentIds: ["claude:idle"],
    });
    expect(wakes).toEqual([{ agentId: "claude:idle", messageIds: ["m-1"] }]);
  });

  it("answers every written presence and names no wakes when the wake read fails, so they wait for the next heartbeat", async () => {
    const failure = new Error("statement timeout");
    mocks.readPendingWakes.mockRejectedValue(failure);
    const logged = vi.spyOn(log, "error").mockImplementation(() => undefined);

    const batch = await write(
      [presence("claude:idle", { wakeable: true }), presence("claude:busy")],
      writeAll
    );

    expect(batch).toEqual({
      results: [
        { agentId: "claude:idle", ok: true },
        { agentId: "claude:busy", ok: true },
      ],
      wakes: [],
    });
    expect(logged).toHaveBeenCalledWith(
      "Failed to update Session Mesh presence",
      { error: failure }
    );
  });

  it("reads no wakes when no session says it can be woken", async () => {
    const { wakes } = await write([presence("claude:a")], writeAll);

    expect(mocks.readPendingWakes).not.toHaveBeenCalled();
    expect(wakes).toEqual([]);
  });
});

describe("writePresenceBatch label (ISS-14377)", () => {
  it("AC-2 writes a labelled presence with its label and an older Desktop's presence with none", async () => {
    const upsert = vi.fn(writeAll);

    const { results } = await write(
      [
        { ...presence("claude:named"), label: "  fleet-orchestrator  " },
        presence("claude:older-desktop"),
      ],
      upsert
    );

    expect(results).toEqual([
      { agentId: "claude:named", ok: true },
      { agentId: "claude:older-desktop", ok: true },
    ]);
    expect(
      upsert.mock.calls.map(([input]) => [input.agentId, input.label])
    ).toEqual([
      ["claude:named", "fleet-orchestrator"],
      ["claude:older-desktop", undefined],
    ]);
  });

  it.each([
    ["a control character", "fleet\u0007orchestrator"],
    ["a line break", "fleet\norchestrator"],
    ["a bidi override", "fleet\u202eorchestrator"],
    ["a bidi isolate", "fleet\u2066orchestrator"],
    ["a line separator", "fleet\u2028orchestrator"],
    ["a paragraph separator", "fleet\u2029orchestrator"],
    ["more than 200 characters", "a".repeat(201)],
    ["only spaces", "   "],
    ["a value that is not text", 42],
  ])(
    "AC-4 writes a presence whose label has %s without the label, answers ok for it, and writes the others as usual",
    async (_name, label) => {
      const upsert = vi.fn(writeAll);

      const { results } = await write(
        [
          presence("claude:a"),
          { ...presence("claude:bad-label"), label },
          presence("claude:b"),
        ],
        upsert
      );

      expect(results).toEqual([
        { agentId: "claude:a", ok: true },
        { agentId: "claude:bad-label", ok: true },
        { agentId: "claude:b", ok: true },
      ]);
      expect(
        upsert.mock.calls.map(([input]) => [
          input.agentId,
          input.label,
          input.labelRejected,
        ])
      ).toEqual([
        ["claude:a", undefined, undefined],
        ["claude:bad-label", undefined, true],
        ["claude:b", undefined, undefined],
      ]);
    }
  );
});
