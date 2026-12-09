import type { BranchPageDetail } from "@repo/api/src/types/branch";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { Prisma } from "@repo/database";
import { describe, expect, it, vi } from "vitest";
import { attachSessionPrimaryModels } from "./branch-session-models";

type SessionModelReadClient = Parameters<typeof attachSessionPrimaryModels>[0];
type BranchSession = BranchPageDetail["sessions"][number];

describe("attachSessionPrimaryModels (ISS-14926)", () => {
  it("AC-3: stamps each session with its own model from one org-scoped statement", async () => {
    const queryRaw = vi.fn().mockResolvedValue([
      { artifactId: "session-1", model: "claude-opus-5-5" },
      { artifactId: "session-2", model: "gpt-5" },
    ]);
    const sessions = [sessionRow("session-1"), sessionRow("session-2")];

    await attachSessionPrimaryModels(clientWith(queryRaw), "org-1", sessions);

    expect(sessions.map((session) => session.primaryModel)).toEqual([
      "claude-opus-5-5",
      "gpt-5",
    ]);
    expect(queryRaw).toHaveBeenCalledTimes(1);
    const statement = statementOf(queryRaw);
    expect(statement.values).toEqual(["org-1", ["session-1", "session-2"]]);
    expect(statement.text).toContain("FROM session_detail");
    expect(statement.text).toContain("organization_id = $1::uuid");
    expect(statement.text).toContain("artifact_id = ANY($2::uuid[])");
  });

  it("AC-3: omits primaryModel for a session the read returns no model for", async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValue([{ artifactId: "session-1", model: "gpt-5" }]);
    const sessions = [sessionRow("session-1"), sessionRow("session-2")];

    await attachSessionPrimaryModels(clientWith(queryRaw), "org-1", sessions);

    expect(sessions[0]?.primaryModel).toBe("gpt-5");
    expect(Object.hasOwn(sessions[1] ?? {}, "primaryModel")).toBe(false);
    expect(statementOf(queryRaw).text).toContain("artifact.status");
  });

  it("preserves lifecycle status even when a session has no model", async () => {
    const queryRaw = vi.fn().mockResolvedValue([
      { artifactId: "session-1", model: null, status: SESSION_STATUS.INACTIVE },
      { artifactId: "session-2", model: "", status: SESSION_STATUS.ERROR },
    ]);
    const sessions = [sessionRow("session-1"), sessionRow("session-2")];
    await attachSessionPrimaryModels(clientWith(queryRaw), "org-1", sessions);
    expect(sessions.map((session) => session.status)).toEqual([
      SESSION_STATUS.INACTIVE,
      SESSION_STATUS.ERROR,
    ]);
    expect(
      sessions.every((session) => !Object.hasOwn(session, "primaryModel"))
    ).toBe(true);
  });

  it("binds a session listed twice once, and stamps both rows", async () => {
    const queryRaw = vi
      .fn()
      .mockResolvedValue([
        { artifactId: "session-1", model: "claude-opus-5-5" },
      ]);
    const sessions = [sessionRow("session-1"), sessionRow("session-1")];

    await attachSessionPrimaryModels(clientWith(queryRaw), "org-1", sessions);

    expect(statementOf(queryRaw).values).toEqual(["org-1", ["session-1"]]);
    expect(sessions.map((session) => session.primaryModel)).toEqual([
      "claude-opus-5-5",
      "claude-opus-5-5",
    ]);
  });

  it("issues no statement when the branch has no sessions", async () => {
    const queryRaw = vi.fn();

    await attachSessionPrimaryModels(clientWith(queryRaw), "org-1", []);

    expect(queryRaw).not.toHaveBeenCalled();
  });

  it("binds every session id as one array, whatever the count", async () => {
    const ids = Array.from(
      { length: 70_000 },
      (_, index) => `session-${index}`
    );
    const queryRaw = vi.fn().mockResolvedValue([]);

    await attachSessionPrimaryModels(
      clientWith(queryRaw),
      "org-1",
      ids.map((id) => sessionRow(id))
    );

    expect(queryRaw).toHaveBeenCalledTimes(1);
    const { values } = statementOf(queryRaw);
    expect(values).toHaveLength(2);
    expect(values[1]).toHaveLength(70_000);
  });
});

function clientWith(
  queryRaw: ReturnType<typeof vi.fn>
): SessionModelReadClient {
  return { $queryRaw: queryRaw } as unknown as SessionModelReadClient;
}

function statementOf(queryRaw: ReturnType<typeof vi.fn>): Prisma.Sql {
  const [query] = queryRaw.mock.calls[0] ?? [];
  if (!(query instanceof Prisma.Sql)) {
    throw new Error("the read issued no Prisma.Sql statement");
  }
  return query;
}

function sessionRow(sessionId: string): BranchSession {
  return { sessionId } as BranchSession;
}
