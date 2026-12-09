import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type MeshDb,
  resetMeshDb,
} from "@/__tests__/support/session-mesh/session-mesh-db.test-helpers";
import { readRosterPage } from "./roster";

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

let db: MeshDb;

function row(agentId: string, context: unknown = {}) {
  return { agentId, repository: "r", context };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  db = resetMeshDb();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("readRosterPage query", () => {
  it("scopes to live org presences only when no filters are given", async () => {
    db.sessionMeshPresence.findMany.mockResolvedValue([]);

    await expect(readRosterPage(ORG)).resolves.toEqual({ agents: [] });
    expect(db.sessionMeshPresence.findMany).toHaveBeenCalledWith({
      where: { organizationId: ORG, expiresAt: { gt: NOW } },
      select: {
        agentId: true,
        label: true,
        repository: true,
        revision: true,
        dirtyStateHash: true,
        configurationHash: true,
        harness: true,
        capabilities: true,
        lineage: true,
        context: true,
        paths: true,
        symbols: true,
        expiresAt: true,
        user: { select: { id: true, firstName: true, lastName: true } },
      },
      orderBy: { agentId: "asc" },
      take: 501,
    });
  });

  it("adds repository, revision, and cursor filters when supplied", async () => {
    db.sessionMeshPresence.findMany.mockResolvedValue([]);

    await readRosterPage(ORG, { repository: "r", revision: "v" }, "agent-5");

    expect(db.sessionMeshPresence.findMany.mock.calls[0]?.[0].where).toEqual({
      organizationId: ORG,
      expiresAt: { gt: NOW },
      repository: "r",
      revision: "v",
      agentId: { gt: "agent-5" },
    });
  });

  it("ignores empty repository, revision, and cursor values", async () => {
    db.sessionMeshPresence.findMany.mockResolvedValue([]);

    await readRosterPage(ORG, { repository: "", revision: "" }, "");

    expect(db.sessionMeshPresence.findMany.mock.calls[0]?.[0].where).toEqual({
      organizationId: ORG,
      expiresAt: { gt: NOW },
    });
  });
});

describe("readRosterPage context redaction", () => {
  it("collapses restricted context and passes every other shape through", async () => {
    db.sessionMeshPresence.findMany.mockResolvedValue([
      row("a", { sensitivity: "restricted", summary: "secret plan" }),
      row("b", { sensitivity: "normal", summary: "public" }),
      row("c", null),
      row("d", "raw"),
      row("e", [{ sensitivity: "restricted" }]),
    ]);

    const page = await readRosterPage(ORG);

    expect(page.agents.map((agent) => agent.context)).toEqual([
      { sensitivity: "restricted" },
      { sensitivity: "normal", summary: "public" },
      null,
      "raw",
      [{ sensitivity: "restricted" }],
    ]);
    expect(page).not.toHaveProperty("nextCursor");
  });
});

describe("readRosterPage pagination", () => {
  it("returns 500 agents and the last agent id as the cursor when more exist", async () => {
    const rows = Array.from({ length: 501 }, (_, index) =>
      row(`agent-${String(index).padStart(3, "0")}`)
    );
    db.sessionMeshPresence.findMany.mockResolvedValue(rows);

    const page = await readRosterPage(ORG);

    expect(page.agents).toHaveLength(500);
    expect(page.nextCursor).toBe("agent-499");
  });
});

describe("readRosterPage subagents (ISS-14107 AC-25)", () => {
  const OWNER = "0199a1b2-0000-7000-8000-000000000002";
  const OTHER = "0199a1b2-0000-7000-8000-000000000003";
  const member = (agentId: string, sessionId: string, userId = OWNER) => ({
    agentId,
    repository: "r",
    harness: "claude",
    context: {},
    lineage: { sessionId },
    user: { id: userId, firstName: null, lastName: null },
  });
  const family = (
    sessionId: string,
    members: number,
    hasParent: boolean,
    userId = OWNER
  ) => ({ userId, harness: "claude", sessionId, members, hasParent });

  it("shows another user a parent with its subagent count instead of one entry per subagent", async () => {
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:child-1", "parent"),
      member("claude:child-2", "parent"),
      member("claude:parent", "parent"),
    ]);
    db.$queryRaw.mockResolvedValue([family("parent", 3, true)]);

    const page = await readRosterPage(ORG, undefined, undefined, OTHER);

    expect(
      page.agents.map((agent) => [
        agent.agentId,
        "subagents" in agent ? agent.subagents : undefined,
      ])
    ).toEqual([["claude:parent", 2]]);
  });

  it("still lists a session's subagents to its own user, with the count on the parent", async () => {
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:child-1", "parent"),
      member("claude:parent", "parent"),
    ]);
    db.$queryRaw.mockResolvedValue([family("parent", 2, true)]);

    const page = await readRosterPage(ORG, undefined, undefined, OWNER);

    expect(page.agents.map((agent) => agent.agentId)).toEqual([
      "claude:child-1",
      "claude:parent",
    ]);
    expect(page.agents[1]).toMatchObject({ subagents: 1 });
    expect(page.agents[0]).not.toHaveProperty("subagents");
  });

  it("keeps a subagent listed to another user when its parent is not live under the same filter", async () => {
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:orphan-child", "gone-parent"),
    ]);
    db.$queryRaw.mockResolvedValue([family("gone-parent", 1, false)]);

    const page = await readRosterPage(ORG, undefined, undefined, OTHER);

    expect(page.agents.map((agent) => agent.agentId)).toEqual([
      "claude:orphan-child",
    ]);
  });

  it("gives a session with no subagents no count, and keeps two users' sessions with the same session id apart", async () => {
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:child", "shared-id", OTHER),
      member("claude:shared-id", "shared-id", OWNER),
    ]);
    db.$queryRaw.mockResolvedValue([
      family("shared-id", 1, true, OWNER),
      family("shared-id", 1, false, OTHER),
    ]);

    const page = await readRosterPage(ORG, undefined, undefined, OWNER);

    expect(page.agents.map((agent) => agent.agentId)).toEqual([
      "claude:child",
      "claude:shared-id",
    ]);
    expect(page.agents[1]).not.toHaveProperty("subagents");
  });

  it("continues after collapsed subagents: the cursor is the last row read, not the last row shown", async () => {
    const rows = [
      member("claude:parent", "parent"),
      ...Array.from({ length: 500 }, (_, index) =>
        member(`claude:z-child-${String(index).padStart(3, "0")}`, "parent")
      ),
    ];
    db.sessionMeshPresence.findMany.mockResolvedValue(rows);
    db.$queryRaw.mockResolvedValue([family("parent", 501, true)]);

    const page = await readRosterPage(ORG, undefined, undefined, OTHER);

    expect(page.agents.map((agent) => agent.agentId)).toEqual([
      "claude:parent",
    ]);
    expect(page.agents[0]).toMatchObject({ subagents: 500 });
    expect(page.nextCursor).toBe("claude:z-child-498");
  });

  it("counts families in one statement, and in none when the page holds no shell-session rows", async () => {
    db.sessionMeshPresence.findMany.mockResolvedValue([
      member("claude:parent", "parent"),
    ]);
    db.$queryRaw.mockResolvedValue([family("parent", 1, true)]);
    await readRosterPage(ORG, { repository: "r" }, undefined, OTHER);
    expect(db.$queryRaw).toHaveBeenCalledTimes(1);

    db.$queryRaw.mockClear();
    db.sessionMeshPresence.findMany.mockResolvedValue([row("legacy-agent")]);
    await readRosterPage(ORG, undefined, undefined, OTHER);
    expect(db.$queryRaw).not.toHaveBeenCalled();
  });
});

describe("readRosterPage label (ISS-14377)", () => {
  it("AC-3 returns a session's label right after its Mesh ID, and no label key for a session with none", async () => {
    db.sessionMeshPresence.findMany.mockResolvedValue([
      { ...row("claude:a"), label: "fleet-orchestrator" },
      { ...row("claude:b"), label: null },
      row("claude:c"),
    ]);

    const { agents } = await readRosterPage(ORG);

    expect(agents).toEqual([
      {
        agentId: "claude:a",
        label: "fleet-orchestrator",
        repository: "r",
        context: {},
      },
      { agentId: "claude:b", repository: "r", context: {} },
      { agentId: "claude:c", repository: "r", context: {} },
    ]);
    expect(Object.keys(agents[0] ?? {}).slice(0, 2)).toEqual([
      "agentId",
      "label",
    ]);
    expect(Object.hasOwn(agents[1] ?? {}, "label")).toBe(false);
  });

  it("AC-3 keeps the label on a restricted presence whose context is collapsed", async () => {
    db.sessionMeshPresence.findMany.mockResolvedValue([
      {
        ...row("claude:a", { sensitivity: "restricted", summary: "secret" }),
        label: "fleet-orchestrator",
      },
    ]);

    const { agents } = await readRosterPage(ORG);

    expect(agents).toEqual([
      {
        agentId: "claude:a",
        label: "fleet-orchestrator",
        repository: "r",
        context: { sensitivity: "restricted" },
      },
    ]);
  });
});
