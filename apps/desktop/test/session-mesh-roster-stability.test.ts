import { writeFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_MESH_INBOX_PAGES_PER_POLL,
  SESSION_MESH_OPEN_SESSION_BACKSTOP_MS,
} from "../src/main/session-mesh/session-mesh-session-registry.js";
import { deferred } from "./deferred.js";
import {
  createMeshHarness,
  disposeMeshHarnesses,
  isInboxGet,
  isPresencePost,
  type MeshRequest,
  meshDelivery,
  meshEvent,
  sessionEvent,
} from "./session-mesh-runtime-cov-iss11283-harness.js";
import { isBatchPost } from "./session-mesh-wake-runtime-harness.js";

const TEN_MINUTES = 600_000;
const AGENT_FORBIDDEN = "session_mesh_agent_forbidden";

afterEach(() => {
  vi.useRealTimers();
  disposeMeshHarnesses();
});

function batchedAgents(request: MeshRequest): string[] {
  const presences = request.body?.presences;
  return Array.isArray(presences)
    ? presences.map((presence: { agentId: string }) => presence.agentId)
    : [];
}

function batchedContexts(request: MeshRequest | undefined): object[] {
  const presences = request?.body?.presences;
  return Array.isArray(presences)
    ? presences.map((presence: { context: object }) => presence.context)
    : [];
}

function inboxGetFor(agentId: string) {
  return (request: MeshRequest) =>
    isInboxGet(request) && request.query.get("agentId") === agentId;
}

function batchCloud(refused: ReadonlySet<string> = new Set()) {
  return (request: MeshRequest) =>
    isBatchPost(request)
      ? Response.json({
          success: true,
          data: {
            results: batchedAgents(request).map((agentId) =>
              refused.has(agentId)
                ? { agentId, ok: false, code: AGENT_FORBIDDEN }
                : { agentId, ok: true }
            ),
          },
        })
      : undefined;
}

function tickingHarness(directory?: string) {
  vi.useFakeTimers();
  const h = createMeshHarness(directory);
  h.state.respond = batchCloud();
  const runtime = h.runtime();
  const tick = async () => {
    await vi.advanceTimersByTimeAsync(5000);
    await runtime.whenIdle();
  };
  const begin = async (sessionId: string) => {
    await runtime.handle(sessionEvent("SessionStart", sessionId));
    await runtime.whenIdle();
  };
  const start = async () => {
    runtime.start();
    await runtime.whenIdle();
  };
  const lastBatch = () => h.requests.filter(isBatchPost).at(-1);
  return { h, runtime, tick, begin, start, lastBatch };
}

describe("ISS-14107 presence lifecycle", () => {
  it("AC-5 keeps a session listed after its turn ends, with the normal lifetime and marked as between turns", async () => {
    const { h, runtime, tick, begin, start, lastBatch } = tickingHarness();
    await begin("s1");
    await runtime.handle(sessionEvent("Stop", "s1"));
    await runtime.whenIdle();

    expect(
      h.requests
        .filter(isPresencePost)
        .filter((request) => request.body?.agentId === "claude:s1")
        .at(-1)?.body
    ).toMatchObject({
      expiresInSeconds: 90,
      context: { betweenTurns: true },
    });
    await start();
    await tick();
    expect(batchedAgents(lastBatch() as MeshRequest)).toEqual(["claude:s1"]);
    expect(batchedContexts(lastBatch())[0]).toMatchObject({
      betweenTurns: true,
    });
    const listed = await runtime.handle(
      meshEvent("MeshCommand", { operation: "list", agentId: "claude:s1" })
    );
    expect(listed.commandResult).toHaveProperty("agents");
  });

  it("clears the between-turns mark at the session's next hook event", async () => {
    const { runtime, tick, begin, start, lastBatch } = tickingHarness();
    await begin("s1");
    await runtime.handle(sessionEvent("Stop", "s1"));
    await runtime.whenIdle();
    await runtime.handle(sessionEvent("UserPromptSubmit", "s1"));
    await runtime.whenIdle();
    await start();
    await tick();

    expect(batchedContexts(lastBatch())).toHaveLength(1);
    expect(batchedContexts(lastBatch())[0]).not.toHaveProperty("betweenTurns");
  });

  it("does not poll the inbox of a session that is between turns, and polls one that is in a turn", async () => {
    const { h, runtime, tick, begin, start } = tickingHarness();
    await begin("waiting");
    await begin("working");
    await runtime.handle(sessionEvent("Stop", "waiting"));
    await runtime.whenIdle();
    h.state.inboxFor = (agentId) => [
      meshDelivery({
        id: "0199a1b2-0000-7000-8000-0000000000aa",
        recipientAgentId: agentId,
        summary: "pending",
      }),
    ];
    await start();
    const waiting = h.count(inboxGetFor("claude:waiting"));
    const working = h.count(inboxGetFor("claude:working"));
    const receipts = Object.keys(h.ledger().receipts).length;

    await tick();
    await tick();

    expect(h.count(inboxGetFor("claude:waiting")) - waiting).toBe(0);
    expect(h.count(inboxGetFor("claude:working")) - working).toBe(2);
    expect(
      Object.values(h.ledger().receipts).filter(
        (receipt) => receipt.agentId === "claude:waiting"
      )
    ).toEqual([]);
    expect(Object.keys(h.ledger().receipts).length).toBeGreaterThanOrEqual(
      receipts
    );
  });

  it("AC-5 keeps a session listed through ten minutes with no hook event and through a clock jump", async () => {
    const { h, tick, begin, start, lastBatch } = tickingHarness();
    await begin("s1");
    await start();
    h.state.now += TEN_MINUTES;

    await tick();

    expect(batchedAgents(lastBatch() as MeshRequest)).toEqual(["claude:s1"]);
  });

  it("ends a session that sent no hook event for the backstop, and keeps one just inside it", async () => {
    const { h, tick, begin, start } = tickingHarness();
    await begin("s1");
    await start();
    h.state.now += SESSION_MESH_OPEN_SESSION_BACKSTOP_MS;
    await tick();
    const before = h.count(isBatchPost);
    expect(h.ledger().sessions).toHaveLength(1);

    h.state.now += 1;
    await tick();

    expect(h.count(isBatchPost)).toBe(before);
    expect(h.ledger().sessions).toEqual([]);
  });

  it("uses 24 hours as the backstop until the product decision lands", () => {
    expect(SESSION_MESH_OPEN_SESSION_BACKSTOP_MS).toBe(86_400_000);
  });
});

describe("ISS-14107 batched heartbeat", () => {
  it("refreshes every open session in one request per tick", async () => {
    const { h, tick, begin, start, lastBatch } = tickingHarness();
    await begin("s1");
    await begin("s2");
    await begin("s3");
    await start();
    const batches = h.count(isBatchPost);
    const posts = h.count(isPresencePost);

    await tick();

    expect(h.count(isBatchPost) - batches).toBe(1);
    expect(h.count(isPresencePost) - posts).toBe(0);
    expect(batchedAgents(lastBatch() as MeshRequest).sort()).toEqual([
      "claude:s1",
      "claude:s2",
      "claude:s3",
    ]);
  });

  it("splits more than fifty open sessions across requests of at most fifty", async () => {
    const { h, tick, begin, start } = tickingHarness();
    for (let index = 0; index < 51; index += 1) {
      await begin(`s${index}`);
    }
    await start();
    const before = h.requests.filter(isBatchPost).length;

    await tick();

    expect(
      h.requests
        .filter(isBatchPost)
        .slice(before)
        .map((request) => batchedAgents(request).length)
    ).toEqual([50, 1]);
  });

  it("falls back to one presence request per session against a cloud without the batch route, and stops asking for it", async () => {
    const { h, tick, begin, start } = tickingHarness();
    h.state.respond = (request) =>
      isBatchPost(request)
        ? Response.json({ success: false, error: "Not found" }, { status: 404 })
        : undefined;
    await begin("s1");
    await begin("s2");
    await start();
    const batches = h.count(isBatchPost);
    const posts = h.count(isPresencePost);

    await tick();

    expect(batches).toBe(1);
    expect(h.count(isBatchPost)).toBe(1);
    expect(h.count(isPresencePost) - posts).toBe(2);
  });

  it("AC-6 keeps refreshing and polling the other sessions when one session is refused, says so once, and leaves that session alone for a minute", async () => {
    const { h, tick, begin, start } = tickingHarness();
    h.state.respond = batchCloud(new Set(["claude:s1"]));
    await begin("s1");
    await begin("s2");
    await start();
    const failure =
      "Session Mesh presence refresh failed for claude:s1: Error: Session Mesh presence refused: session_mesh_agent_forbidden";
    const polls = h.count(inboxGetFor("claude:s2"));

    await tick();
    await tick();

    expect(h.count(inboxGetFor("claude:s2")) - polls).toBe(2);
    expect(h.count(inboxGetFor("claude:s1"))).toBe(1);
    expect(h.logs.filter((line) => line === failure)).toHaveLength(1);
    expect(
      batchedAgents(h.requests.filter(isBatchPost).at(-1) as MeshRequest)
    ).toEqual(["claude:s2"]);

    h.state.now += 60_000;
    await tick();
    expect(
      batchedAgents(h.requests.filter(isBatchPost).at(-1) as MeshRequest).sort()
    ).toEqual(["claude:s1", "claude:s2"]);
  });

  it("AC-6 on the per-session route, refreshes the session after one whose request fails", async () => {
    const { h, tick, begin, start } = tickingHarness();
    await begin("s1");
    await begin("s2");
    h.state.respond = (request) => {
      if (isBatchPost(request)) {
        return Response.json({ success: false }, { status: 404 });
      }
      return isPresencePost(request) && request.body?.agentId === "claude:s1"
        ? new Response("offline", { status: 503 })
        : undefined;
    };
    await start();
    const s2 = h.requests
      .filter(isPresencePost)
      .filter((request) => request.body?.agentId === "claude:s2").length;

    await tick();

    expect(
      h.requests
        .filter(isPresencePost)
        .filter((request) => request.body?.agentId === "claude:s2").length - s2
    ).toBe(1);
    expect(h.logs).toContain(
      "Session Mesh presence refresh failed for claude:s1: Error: Session Mesh cloud returned 503"
    );
  });

  it("ends the pass when the whole heartbeat request fails, and tries again on the next tick", async () => {
    const { h, tick, begin, start } = tickingHarness();
    await begin("s1");
    await start();
    h.state.respond = (request) =>
      isBatchPost(request)
        ? new Response("unavailable", { status: 503 })
        : undefined;
    const polls = h.count(isInboxGet);
    const batches = h.count(isBatchPost);

    await tick();
    await tick();

    expect(h.count(isBatchPost) - batches).toBe(2);
    expect(h.count(isInboxGet) - polls).toBe(0);
    expect(h.logs).toContain(
      "Session Mesh heartbeat failed: Error: Session Mesh cloud returned 503"
    );
  });
});

describe("ISS-14107 lanes", () => {
  it("AC-17 runs a hook event while a heartbeat is still waiting on the cloud", async () => {
    const { h, runtime, begin } = tickingHarness();
    await begin("s1");
    const hold = deferred<void>();
    h.state.respond = async (request) => {
      if (isBatchPost(request)) {
        await hold.promise;
      }
      return batchCloud()(request);
    };
    runtime.start();
    await vi.advanceTimersByTimeAsync(0);
    const posts = h.count(isPresencePost);

    await runtime.handle(sessionEvent("SessionStart", "s2"));
    await vi.advanceTimersByTimeAsync(0);

    expect(
      h.requests
        .filter(isPresencePost)
        .slice(posts)
        .map((request) => request.body?.agentId)
    ).toContain("claude:s2");
    hold.resolve();
    await runtime.whenIdle();
  });
});

describe("ISS-14107 tolerant inbox", () => {
  it("AC-19 delivers the readable message of a page that also holds a kind this build does not know, and says once that it skipped a row", async () => {
    const h = createMeshHarness();
    const unknownKind = meshDelivery({
      id: "0199a1b2-0000-7000-8000-0000000000b1",
      recipientAgentId: "claude:session-1",
      summary: "from a newer build",
    });
    h.state.inboxFor = () =>
      [
        {
          ...unknownKind,
          message: { ...unknownKind.message, kind: "escalation" },
        },
        meshDelivery({
          id: "0199a1b2-0000-7000-8000-0000000000b2",
          recipientAgentId: "claude:session-1",
          summary: "readable request",
        }),
      ] as ReturnType<typeof meshDelivery>[];
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart"));
    await runtime.whenIdle();

    const delivered = await runtime.handle(sessionEvent("UserPromptSubmit"));
    await runtime.whenIdle();
    await runtime.handle(sessionEvent("UserPromptSubmit"));
    await runtime.whenIdle();

    expect(delivered.additionalContext).toContain("readable request");
    expect(delivered.additionalContext).not.toContain("from a newer build");
    expect(
      h.logs.filter(
        (line) =>
          line === "Session Mesh skipped 1 inbox row(s) this build cannot read"
      )
    ).toHaveLength(1);
  });
});

describe("ISS-14107 inbox past unreadable pages", () => {
  it("follows the inbox cursor past a page with nothing this build can read, and delivers the readable message on the next page", async () => {
    const h = createMeshHarness();
    const unreadable = meshDelivery({
      id: "0199a1b2-0000-7000-8000-0000000000c1",
      recipientAgentId: "claude:session-1",
      summary: "from a newer build",
    });
    h.state.respond = (request) => {
      if (!isInboxGet(request)) {
        return;
      }
      return request.query.get("cursor") === "direct:page-1"
        ? Response.json({
            success: true,
            data: {
              messages: [
                meshDelivery({
                  id: "0199a1b2-0000-7000-8000-0000000000c2",
                  recipientAgentId: "claude:session-1",
                  summary: "readable on page two",
                }),
              ],
            },
          })
        : Response.json({
            success: true,
            data: {
              messages: [
                {
                  ...unreadable,
                  message: { ...unreadable.message, kind: "escalation" },
                },
              ],
              nextCursor: "direct:page-1",
            },
          });
    };
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart"));
    await runtime.whenIdle();

    const delivered = await runtime.handle(sessionEvent("UserPromptSubmit"));
    await runtime.whenIdle();

    expect(delivered.additionalContext).toContain("readable on page two");
    expect(
      h.requests
        .filter(isInboxGet)
        .map((request) => request.query.get("cursor"))
    ).toContain("direct:page-1");
  });

  it(`reads at most ${SESSION_MESH_INBOX_PAGES_PER_POLL} pages in one poll when none holds a readable message`, async () => {
    const h = createMeshHarness();
    const unreadable = meshDelivery({
      id: "0199a1b2-0000-7000-8000-0000000000c3",
      recipientAgentId: "claude:session-1",
      summary: "from a newer build",
    });
    let page = 0;
    h.state.respond = (request) => {
      if (!isInboxGet(request)) {
        return;
      }
      page += 1;
      return Response.json({
        success: true,
        data: {
          messages: [
            {
              ...unreadable,
              message: { ...unreadable.message, kind: "escalation" },
            },
          ],
          nextCursor: `direct:page-${page}`,
        },
      });
    };
    const runtime = h.runtime();
    await runtime.handle(sessionEvent("SessionStart"));
    await runtime.whenIdle();
    const before = h.count(isInboxGet);

    await runtime.handle(sessionEvent("UserPromptSubmit"));
    await runtime.whenIdle();

    expect(h.count(isInboxGet) - before).toBe(
      SESSION_MESH_INBOX_PAGES_PER_POLL
    );
  });
});

describe("ISS-14107 roster survives a Desktop restart", () => {
  it("lists the open sessions again from the ledger, without a new hook event, and not one that ended", async () => {
    const first = tickingHarness();
    await first.begin("open-a");
    await first.begin("open-b");
    await first.begin("ended");
    await first.runtime.handle(sessionEvent("SessionEnd", "ended"));
    await first.runtime.whenIdle();
    expect(
      first.h.ledger().sessions?.map((session) => session.agentId)
    ).toEqual(["claude:open-a", "claude:open-b"]);
    first.runtime.stop();

    const second = tickingHarness(first.h.directory);
    await second.start();

    expect(batchedAgents(second.lastBatch() as MeshRequest).sort()).toEqual([
      "claude:open-a",
      "claude:open-b",
    ]);
    const listed = await second.runtime.handle(
      meshEvent("MeshCommand", { operation: "list", agentId: "claude:open-a" })
    );
    expect(listed.commandResult).toHaveProperty("agents");
  });

  it("does not restore a session whose last hook event is past the backstop, or another account's", async () => {
    const first = tickingHarness();
    await first.begin("stale");
    first.runtime.stop();
    const ledger = first.h.ledger();
    writeFileSync(
      first.h.ledgerFile,
      JSON.stringify({
        ...ledger,
        sessions: [
          ...(ledger.sessions ?? []),
          {
            agentId: "claude:other-account",
            sessionId: "other-account",
            harness: "claude",
            sourceKey: "another-source",
            cwd: "/repo",
            touched: first.h.state.now,
          },
        ],
      })
    );

    const second = tickingHarness(first.h.directory);
    second.h.state.now += SESSION_MESH_OPEN_SESSION_BACKSTOP_MS + 600_000;
    await second.start();

    expect(second.h.count(isBatchPost)).toBe(0);
    expect(second.h.count(isPresencePost)).toBe(0);
  });

  it("restoring is not activity: the backstop keeps counting from the session's last hook event", async () => {
    const first = tickingHarness();
    await first.begin("s1");
    first.runtime.stop();

    const second = tickingHarness(first.h.directory);
    second.h.state.now += SESSION_MESH_OPEN_SESSION_BACKSTOP_MS - 600_000;
    await second.start();
    expect(batchedAgents(second.lastBatch() as MeshRequest)).toEqual([
      "claude:s1",
    ]);
    const batches = second.h.count(isBatchPost);

    second.h.state.now += 1_200_000;
    await second.tick();

    expect(second.h.count(isBatchPost)).toBe(batches);
  });

  it("restores a subagent under its own Mesh ID and its parent's session", async () => {
    const first = tickingHarness();
    await first.runtime.handle(
      meshEvent("SubagentStart", {
        agent_id: "child",
        session_id: "parent",
        cwd: "/repo",
      })
    );
    await first.runtime.whenIdle();
    first.runtime.stop();

    const second = tickingHarness(first.h.directory);
    await second.start();

    expect(
      second.h.requests.find(
        (request) =>
          isPresencePost(request) && request.body?.agentId === "claude:child"
      )?.body
    ).toMatchObject({
      agentId: "claude:child",
      lineage: { sessionId: "parent" },
    });
  });

  it("starts with no sessions from a ledger written before sessions were kept", async () => {
    const h = createMeshHarness();
    writeFileSync(
      h.ledgerFile,
      JSON.stringify({ version: 1, operations: [], receipts: {} })
    );
    const runtime = h.runtime();
    runtime.start();
    await runtime.whenIdle();

    expect(h.count(isPresencePost)).toBe(0);
    expect(h.logs).toEqual([]);
    runtime.stop();
  });
});
