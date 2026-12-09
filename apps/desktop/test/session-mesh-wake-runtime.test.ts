import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  SESSION_MESH_WAKE_DIRECTORY,
  SESSION_MESH_WAKE_PICKUP_MS,
  sessionMeshWakeNotice,
} from "../src/main/session-mesh/session-mesh-wake.js";
import {
  createMeshHarness,
  disposeMeshHarnesses,
  meshDelivery,
  meshEvent,
  sessionEvent,
} from "./session-mesh-runtime-cov-iss11283-harness.js";
import {
  ARMED,
  batched,
  idleSession,
  isBatchPost,
  MESSAGE,
  wakeHarness,
} from "./session-mesh-wake-runtime-harness.js";

afterEach(() => {
  vi.useRealTimers();
  disposeMeshHarnesses();
});

describe("ISS-14107 waking an idle session through the runtime", () => {
  it("tells the cloud an idle session can be woken only when it started with the watch hooks", async () => {
    const armed = await idleSession();
    await armed.tick();
    const unarmed = wakeHarness();
    await unarmed.send("SessionStart");
    await unarmed.send("Stop");
    await unarmed.start();
    await unarmed.tick();

    expect(armed.lastBatch()).toEqual([["claude:s1", true]]);
    expect(unarmed.lastBatch()).toEqual([["claude:s1", undefined]]);
  });

  it("does not call a session wakeable while it is in a turn", async () => {
    const { send, tick, lastBatch } = await idleSession();

    await send("UserPromptSubmit", { prompt: "go" });
    await tick();

    expect(lastBatch()).toEqual([["claude:s1", undefined]]);
  });

  it("AC-37 touches the session's file when the heartbeat names a message for it, and answers the hook once with the notice", async () => {
    let waiting: Record<string, string[]> = {};
    const { tick, hook, wakeFile } = await idleSession(() => waiting);
    await tick();
    const before = existsSync(wakeFile);

    waiting = { "claude:s1": [MESSAGE] };
    await tick();

    expect(before).toBe(false);
    expect(readFileSync(wakeFile, "utf8")).toBe("");
    expect(await hook()).toEqual({ wake: sessionMeshWakeNotice(MESSAGE) });
    expect(await hook()).toEqual({ release: true });
  });

  it("answers nothing to a hook run by a file left from an earlier Desktop run, or touched by something else", async () => {
    const { hook, wakeFile } = await idleSession();
    writeFileSync(wakeFile, "");

    expect(await hook()).toEqual({ release: true });
  });

  it("AC-40 answers nothing to a hook that names a subagent", async () => {
    let waiting: Record<string, string[]> = {};
    const { tick, hook } = await idleSession(() => waiting);
    await tick();
    waiting = { "claude:s1": [MESSAGE] };
    await tick();

    expect(await hook({ agent_id: "sub-1" })).toEqual({ release: true });
  });

  it("removes the session's file and stops waking it when the session ends", async () => {
    let waiting: Record<string, string[]> = {};
    const { send, tick, hook, wakeFile } = await idleSession(() => waiting);
    await tick();
    waiting = { "claude:s1": [MESSAGE] };
    await tick();

    await send("SessionEnd");

    expect(existsSync(wakeFile)).toBe(false);
    expect(await hook()).toEqual({ release: true });
  });

  it(`stops telling the cloud a session is wakeable when a touch goes unanswered for ${SESSION_MESH_WAKE_PICKUP_MS} ms, until the session starts again`, async () => {
    let waiting: Record<string, string[]> = {};
    const { h, send, tick, lastBatch } = await idleSession(() => waiting);
    await tick();
    waiting = { "claude:s1": [MESSAGE] };
    await tick();

    h.state.now += SESSION_MESH_WAKE_PICKUP_MS + 1;
    await tick();
    const afterTheDeadline = lastBatch();
    await send("SessionStart", { ...ARMED, source: "resume" });
    await send("Stop");
    await tick();

    expect(afterTheDeadline).toEqual([["claude:s1", undefined]]);
    expect(lastBatch()).toEqual([["claude:s1", true]]);
  });

  it("AC-38 turns waking off with the wake command: stored in the ledger, nothing sent to the cloud, a wake already on its way answered with nothing, and no session called wakeable", async () => {
    let waiting: Record<string, string[]> = {};
    const { h, runtime, tick, hook, lastBatch } = await idleSession(
      () => waiting
    );
    await tick();
    waiting = { "claude:s1": [MESSAGE] };
    await tick();
    const sent = h.requests.length;

    const off = await runtime.handle(
      sessionEvent("MeshCommand", "s1", {
        operation: "wake",
        payload: { enabled: false },
      })
    );
    const requestsForTheCommand = h.requests.length - sent;
    const reported = await runtime.handle(
      sessionEvent("MeshCommand", "s1", { operation: "wake" })
    );
    await tick();

    expect(off.commandResult).toEqual({ enabled: false });
    expect(reported.commandResult).toEqual({ enabled: false });
    expect(requestsForTheCommand).toBe(0);
    expect(JSON.parse(readFileSync(h.ledgerFile, "utf8"))).toMatchObject({
      wakeDisabled: true,
    });
    expect(await hook()).toEqual({ release: true });
    expect(lastBatch()).toEqual([["claude:s1", undefined]]);
  });

  it("AC-38 keeps the switch across a Desktop restart, and reads a ledger without it as on", async () => {
    const first = await idleSession();
    const fresh = await first.runtime.handle(
      sessionEvent("MeshCommand", "s1", { operation: "wake" })
    );
    await first.runtime.handle(
      sessionEvent("MeshCommand", "s1", {
        operation: "wake",
        payload: { enabled: false },
      })
    );
    first.runtime.stop();

    const restarted = createMeshHarness(first.h.directory).runtime();
    const afterRestart = await restarted.handle(
      sessionEvent("MeshCommand", "s1", { operation: "wake" })
    );

    expect(fresh.commandResult).toEqual({ enabled: true });
    expect(afterRestart.commandResult).toEqual({ enabled: false });
  });

  it("remembers across a Desktop restart that a session armed its watch, and does not invent it for one that did not", async () => {
    const first = await idleSession();
    await first.runtime.handle(sessionEvent("SessionStart", "s2"));
    await first.runtime.whenIdle();
    await first.tick();
    first.runtime.stop();

    const second = wakeHarness(undefined, first.h.directory);
    await second.start();
    await second.runtime.handle(sessionEvent("Stop", "s1"));
    await second.runtime.handle(sessionEvent("Stop", "s2"));
    await second.runtime.whenIdle();
    await second.tick();

    expect(second.lastBatch()).toEqual([
      ["claude:s1", true],
      ["claude:s2", undefined],
    ]);
  });

  it("AC-32 lists a session that was idle before a Desktop restart as idle and wakeable again, without waiting for its next turn to end", async () => {
    const first = await idleSession();
    await first.tick();
    first.runtime.stop();

    const second = wakeHarness(undefined, first.h.directory);
    await second.start();
    await second.tick();

    expect(second.lastBatch()).toEqual([["claude:s1", true]]);
    expect(
      second.h.requests.filter(isBatchPost).at(-1)?.body?.presences
    ).toMatchObject([{ context: { betweenTurns: true } }]);
  });

  it("keeps the heartbeat working when the cloud names more waiting messages than this build reads, and wakes nothing from that answer", async () => {
    const tooMany = Array.from(
      { length: 21 },
      (_, index) => `0199a1b2-0000-7000-8000-${String(index).padStart(12, "0")}`
    );
    const { h, tick, hook } = await idleSession(() => ({
      "claude:s1": tooMany,
    }));
    await tick();

    expect(
      h.logs.filter((line) => line.includes("Session Mesh heartbeat failed"))
    ).toEqual([]);
    expect(await hook()).toEqual({ release: true });
  });

  it("removes wake files that belong to no open session when it starts", async () => {
    const first = await idleSession();
    await first.tick();
    first.runtime.stop();
    const stale = path.join(
      first.h.directory,
      SESSION_MESH_WAKE_DIRECTORY,
      "ended-long-ago"
    );
    writeFileSync(stale, "");
    writeFileSync(first.wakeFile, "");

    const second = wakeHarness(undefined, first.h.directory);
    await second.start();

    expect(existsSync(stale)).toBe(false);
    expect(existsSync(first.wakeFile)).toBe(true);
  });

  it("AC-36 counts a user's prompt, seen as a hook event, as the end of a run of wakes", async () => {
    let waiting: Record<string, string[]> = {};
    const { h, send, tick, hook } = await idleSession(() => waiting);
    const ids = [1, 2, 3, 4].map(
      (index) => `0199a1b2-0000-7000-8000-00000000000${index}`
    );
    const wakeFor = async (id: string) => {
      waiting = { "claude:s1": [id] };
      await tick();
      const answer = await hook();
      h.state.now += 60_000;
      return answer;
    };
    for (const id of ids.slice(0, 3)) {
      expect(await wakeFor(id)).toHaveProperty("wake");
    }
    const overBudget = await wakeFor(ids[3] as string);

    await send("UserPromptSubmit", { prompt: "carry on" });
    await send("Stop");

    expect(overBudget).toEqual({ release: true });
    expect(await wakeFor(ids[3] as string)).toEqual({
      wake: sessionMeshWakeNotice(ids[3] as string),
    });
  });
});

describe("ISS-14107 a session's wake budget across a Desktop restart", () => {
  const id = (index: number) => `0199a1b2-0000-7000-8000-00000000000${index}`;

  it("AC-36 keeps the run of wakes across a restart: two wakes, a restart, a third allowed, a fourth refused, and the user's prompt ends the run", async () => {
    let waiting: Record<string, string[]> = {};
    const first = await idleSession(() => waiting);
    const wakeFor = async (
      harness: ReturnType<typeof wakeHarness>,
      id: string
    ) => {
      waiting = { "claude:s1": [id] };
      await harness.tick();
      const answer = await harness.hook();
      harness.h.state.now += 60_000;
      return answer;
    };
    await wakeFor(first, id(1));
    await wakeFor(first, id(2));
    first.runtime.stop();

    const second = wakeHarness(() => waiting, first.h.directory);
    second.h.state.now = first.h.state.now;
    await second.start();
    const third = await wakeFor(second, id(3));
    const fourth = await wakeFor(second, id(4));
    await second.send("UserPromptSubmit", { prompt: "carry on" });
    await second.send("Stop");

    expect(third).toEqual({ wake: sessionMeshWakeNotice(id(3)) });
    expect(fourth).toEqual({ release: true });
    expect(await wakeFor(second, id(4))).toEqual({
      wake: sessionMeshWakeNotice(id(4)),
    });
  });

  it("keeps the saved sessions when Desktop starts before it is signed in, and restores them once it is", async () => {
    const first = await idleSession();
    await first.tick();
    first.runtime.stop();
    const second = wakeHarness(undefined, first.h.directory);
    const identity = second.h.state.identity;
    second.h.state.identity = null;
    await second.start();

    second.h.state.identity = identity;
    await second.runtime.handle(sessionEvent("SessionStart", "s2"));
    await second.runtime.whenIdle();
    const saved = second.h
      .ledger()
      .sessions?.map((row) => row.agentId)
      .sort();
    await second.tick();

    expect(saved).toEqual(["claude:s1", "claude:s2"]);
    expect(second.lastBatch()).toContainEqual(["claude:s1", true]);
  });

  it("AC-36 restores a session's run of wakes once Desktop is signed in, when it started before it was", async () => {
    let waiting: Record<string, string[]> = {};
    const first = await idleSession(() => waiting);
    for (let index = 1; index <= 3; index += 1) {
      waiting = { "claude:s1": [id(index)] };
      await first.tick();
      await first.hook();
      first.h.state.now += 60_000;
    }
    first.runtime.stop();
    const second = wakeHarness(() => waiting, first.h.directory);
    second.h.state.now = first.h.state.now;
    const identity = second.h.state.identity;
    second.h.state.identity = null;
    await second.start();

    second.h.state.identity = identity;
    await second.tick();

    expect(second.lastBatch()).toEqual([["claude:s1", undefined]]);
  });

  it("AC-36 keeps a saved run when the session sends a hook after sign-in and before the restore", async () => {
    let waiting: Record<string, string[]> = {};
    const first = await idleSession(() => waiting);
    for (let index = 1; index <= 3; index += 1) {
      waiting = { "claude:s1": [id(index)] };
      await first.tick();
      await first.hook();
      first.h.state.now += 60_000;
    }
    first.runtime.stop();
    const second = wakeHarness(() => waiting, first.h.directory);
    second.h.state.now = first.h.state.now;
    const identity = second.h.state.identity;
    second.h.state.identity = null;
    await second.start();

    second.h.state.identity = identity;
    await second.send("SessionStart", { ...ARMED, source: "resume" });
    await second.send("Stop");
    await second.tick();

    expect(second.lastBatch()).toEqual([["claude:s1", undefined]]);
  });

  it("AC-40 wakes neither a parent nor anyone else for a message the cloud names for its subagent", async () => {
    const { h, tick, hook, wakeFile } = await idleSession();
    h.state.respond = (request) =>
      isBatchPost(request)
        ? Response.json({
            success: true,
            data: {
              results: batched(request).map(([agentId]) => ({
                agentId,
                ok: true,
              })),
              wakes: [{ agentId: "claude:sub-1", messageIds: [MESSAGE] }],
            },
          })
        : undefined;

    await tick();

    expect(existsSync(wakeFile)).toBe(false);
    expect(
      readdirSync(path.join(h.directory, SESSION_MESH_WAKE_DIRECTORY))
    ).toEqual([]);
    expect(await hook()).toEqual({ release: true });
  });
});

describe("ISS-14143 the woken turn's first hook carries the message", () => {
  async function firstHookContext(
    harness: ReturnType<typeof wakeHarness>,
    prompt: string
  ) {
    const first = await harness.runtime.handle(
      sessionEvent("UserPromptSubmit", "s1", { prompt })
    );
    if (first.additionalContext || first.awaitContext === false) {
      return first;
    }
    const awaited = harness.runtime.handle(
      meshEvent("AwaitContext", { session_id: "s1" })
    );
    await harness.runtime.whenIdle();
    return awaited;
  }

  it("AC-1 AC-2 gives the woken turn's first hook the message it was woken for, not the roster-only context cached when its last turn ended", async () => {
    let waiting: Record<string, string[]> = {};
    const harness = await idleSession(() => waiting);
    harness.h.state.inboxFor = (agentId) =>
      agentId === "claude:s1"
        ? [
            meshDelivery({
              id: MESSAGE,
              recipientAgentId: agentId,
              summary: "the message the wake was for",
            }),
          ]
        : [];
    waiting = { "claude:s1": [MESSAGE] };
    await harness.tick();
    const woken = await harness.hook();

    const context = await firstHookContext(
      harness,
      `Stop hook blocking error from command "FileChanged": ${sessionMeshWakeNotice(MESSAGE)}`
    );

    expect(woken).toEqual({ wake: sessionMeshWakeNotice(MESSAGE) });
    expect(context.additionalContext).toContain("the message the wake was for");
  });

  it("still answers a user's own prompt at once from the context it already has", async () => {
    const harness = await idleSession();
    const cachedAtTurnEnd = await harness.runtime.handle(
      sessionEvent("UserPromptSubmit", "s1", { prompt: "carry on" })
    );

    expect(cachedAtTurnEnd.additionalContext).toBeDefined();
  });
});

describe("ISS-14107 waking an idle Codex session through the runtime", () => {
  const THREAD = "01a1d2b7-20a4-7b30-a1d6-a5da1ac64bfa";
  const AGENT = `codex:${THREAD}`;

  function codexHarness(
    state: { loaded: boolean },
    wakes: () => Record<string, string[]> = () => ({}),
    directory?: string
  ) {
    const base = wakeHarness(wakes, directory);
    const checked: string[] = [];
    const sent: { threadId: string; cwd: string; notice: string }[] = [];
    const runtime = base.h.runtime({
      codexWake: {
        isLoaded: (threadId) => {
          checked.push(threadId);
          return Promise.resolve(state.loaded);
        },
        send: (input) => {
          sent.push({
            threadId: input.threadId,
            cwd: input.cwd,
            notice: input.notice,
          });
          return Promise.resolve(true);
        },
      },
    });
    const event = async (hookType: string) => {
      await runtime.handle(
        meshEvent(hookType, { session_id: THREAD, cwd: "/repo" }, "codex")
      );
      await runtime.whenIdle();
    };
    const tick = async () => {
      await vi.advanceTimersByTimeAsync(5000);
      await runtime.whenIdle();
    };
    const start = async () => {
      runtime.start();
      await runtime.whenIdle();
    };
    return { ...base, runtime, event, tick, start, checked, sent };
  }

  it("asks the daemon once when a Codex turn ends, not on each heartbeat, and tells the cloud the session can be woken", async () => {
    const { event, tick, start, lastBatch, checked } = codexHarness({
      loaded: true,
    });
    await event("SessionStart");
    await event("Stop");
    await start();

    await tick();
    await tick();
    await tick();

    expect(checked).toEqual([THREAD]);
    expect(lastBatch()).toEqual([[AGENT, true]]);
  });

  it("does not call a Codex session wakeable when the daemon does not hold its thread", async () => {
    const { event, tick, start, lastBatch } = codexHarness({ loaded: false });
    await event("SessionStart");
    await event("Stop");
    await start();

    await tick();

    expect(lastBatch()).toEqual([[AGENT, undefined]]);
  });

  it("sends the notice to the thread when the heartbeat names a message for it", async () => {
    let waiting: Record<string, string[]> = {};
    const { event, tick, start, sent } = codexHarness(
      { loaded: true },
      () => waiting
    );
    await event("SessionStart");
    await event("Stop");
    await start();
    await tick();

    waiting = { [AGENT]: [MESSAGE] };
    await tick();

    expect(sent).toEqual([
      {
        threadId: THREAD,
        cwd: "/repo",
        notice: sessionMeshWakeNotice(MESSAGE),
      },
    ]);
  });

  it("never sends to a Codex session after its SessionEnd, which Codex fires when the daemon unloads the thread, and stops listing it", async () => {
    let waiting: Record<string, string[]> = {};
    const { h, event, tick, start, sent, checked, lastBatch } = codexHarness(
      { loaded: true },
      () => waiting
    );
    await event("SessionStart");
    await event("Stop");
    await start();
    await tick();
    const listedBefore = lastBatch();
    const heartbeatsBefore = h.requests.filter(isBatchPost).length;
    const daemonChecksBefore = checked.length;

    await event("SessionEnd");
    waiting = { [AGENT]: [MESSAGE] };
    await tick();
    await tick();

    expect(listedBefore).toEqual([[AGENT, true]]);
    expect(h.requests.filter(isBatchPost)).toHaveLength(heartbeatsBefore);
    expect(checked).toHaveLength(daemonChecksBefore);
    expect(sent).toEqual([]);
  });

  it("asks the daemon again after a Desktop restart instead of trusting what it knew", async () => {
    const state = { loaded: true };
    const first = codexHarness(state);
    await first.event("SessionStart");
    await first.event("Stop");
    await first.start();
    await first.tick();
    first.runtime.stop();
    state.loaded = false;

    const second = codexHarness(state, undefined, first.h.directory);
    await second.start();
    await second.event("Stop");
    await second.tick();

    expect(second.checked.length).toBeGreaterThan(0);
    expect(second.lastBatch()).toEqual([[AGENT, undefined]]);
  });
});
