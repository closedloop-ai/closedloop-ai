import { describe, expect, it, vi } from "vitest";
import type { CodexDaemon } from "../src/main/session-mesh/session-mesh-codex-daemon.js";
import {
  cacheSessionMeshCodexDaemonTarget,
  createSessionMeshCodexWake,
  resolveSessionMeshCodexDaemonTarget,
  SESSION_MESH_CODEX_MISSING_TARGET_CACHE_MS,
  SESSION_MESH_CODEX_TARGET_CACHE_MS,
  supportsSessionMeshCodexWake,
} from "../src/main/session-mesh/session-mesh-codex-wake.js";

const THREAD = "01a1d2b7-20a4-7b30-a1d6-a5da1ac64bfa";
const CWD = "/work/project";
const NOTICE = "the fixed notice";

type Answers = Record<string, unknown | Error>;

function daemonWith(answers: Answers) {
  const calls: { method: string; params: unknown }[] = [];
  const close = vi.fn();
  const daemon: CodexDaemon = {
    request: (method, params) => {
      calls.push({ method, params });
      const answer = answers[method];
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve(answer);
    },
    close,
  };
  const wake = createSessionMeshCodexWake({
    open: () => Promise.resolve(daemon),
    log: () => undefined,
  });
  return {
    wake,
    calls,
    close,
    methods: () => calls.map((call) => call.method),
  };
}

const thread = (type: string, cwd = CWD) => ({
  "thread/read": { thread: { id: THREAD, status: { type }, cwd } },
});
const send = (wake: ReturnType<typeof daemonWith>["wake"]) =>
  wake.send({ threadId: THREAD, cwd: CWD, notice: NOTICE });

describe("sending a wake to a Codex thread (ISS-14107)", () => {
  it("starts one turn with the notice as its only input, on a thread that is idle in the daemon and in the session's directory", async () => {
    const { wake, calls, close } = daemonWith({
      ...thread("idle"),
      "turn/start": { turn: { id: "turn-1" } },
    });

    expect(await send(wake)).toBe(true);
    expect(calls).toEqual([
      {
        method: "thread/read",
        params: { threadId: THREAD, includeTurns: false },
      },
      {
        method: "turn/start",
        params: {
          threadId: THREAD,
          cwd: CWD,
          input: [{ type: "text", text: NOTICE }],
        },
      },
    ]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("asks whether the wake is still wanted after reading the thread and before starting the turn, and starts nothing on no", async () => {
    const { wake, calls, close } = daemonWith({
      ...thread("idle"),
      "turn/start": { turn: { id: "must-not-happen" } },
    });
    const asked: number[] = [];

    const started = await wake.send({
      threadId: THREAD,
      cwd: CWD,
      notice: NOTICE,
      stillWanted: () => {
        asked.push(calls.length);
        return false;
      },
    });

    expect(started).toBe(false);
    expect(asked).toEqual([1]);
    expect(calls.map((call) => call.method)).toEqual(["thread/read"]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it.each([
    [
      "not loaded: it unloaded, or it lives on another server",
      thread("notLoaded"),
    ],
    ["in a turn", thread("active")],
    ["in a system error state", thread("systemError")],
    ["in a state this build does not know", thread("somethingNewer")],
    [
      "in another directory than the session",
      thread("idle", "/somewhere/else"),
    ],
    [
      "a different thread than the one asked for",
      {
        "thread/read": {
          thread: { id: "another", status: { type: "idle" }, cwd: CWD },
        },
      },
    ],
    ["unreadable", { "thread/read": new Error("no such thread") }],
    [
      "answered in a shape this build cannot read",
      { "thread/read": { nope: true } },
    ],
  ])(
    "only reads, and never resumes, queues or starts anything, when the thread is %s",
    async (_name, answers) => {
      const { wake, methods, close } = daemonWith({
        ...answers,
        "turn/start": { turn: { id: "must-not-happen" } },
      });

      expect(await send(wake)).toBe(false);
      expect(methods()).toEqual(["thread/read"]);
      expect(close).toHaveBeenCalledTimes(1);
    }
  );

  it.each([
    ["refuses the turn", new Error("thread has an active turn")],
    ["answers without a turn", { turn: {} }],
  ])("reports no wake when the daemon %s", async (_name, started) => {
    const { wake, methods, close } = daemonWith({
      ...thread("idle"),
      "turn/start": started,
    });

    expect(await send(wake)).toBe(false);
    expect(methods()).toEqual(["thread/read", "turn/start"]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("reports no wake, and asks nothing, when no connection can be had: Codex not found, too old, or its daemon not running", async () => {
    const wake = createSessionMeshCodexWake({
      open: () => Promise.resolve(null),
      log: () => undefined,
    });

    expect(
      await wake.send({ threadId: THREAD, cwd: CWD, notice: NOTICE })
    ).toBe(false);
    expect(await wake.isLoaded(THREAD)).toBe(false);
  });

  it("reports no wake when opening the connection throws", async () => {
    const wake = createSessionMeshCodexWake({
      open: () => Promise.reject(new Error("spawn failed")),
      log: () => undefined,
    });

    expect(
      await wake.send({ threadId: THREAD, cwd: CWD, notice: NOTICE })
    ).toBe(false);
  });
});

describe("asking whether a Codex thread is loaded (ISS-14107)", () => {
  it.each([
    ["idle", true],
    ["active", true],
    ["notLoaded", false],
    ["systemError", false],
  ])(
    "answers for a thread that reads %s with one read and nothing else",
    async (type, expected) => {
      const { wake, methods, close } = daemonWith(thread(type));

      expect(await wake.isLoaded(THREAD)).toBe(expected);
      expect(methods()).toEqual(["thread/read"]);
      expect(close).toHaveBeenCalledTimes(1);
    }
  );
});

describe("supportsSessionMeshCodexWake", () => {
  it.each([
    ["codex-cli 0.167.2", true],
    ["codex-cli 0.167.3", true],
    ["codex-cli 0.168.0", true],
    ["codex-cli 0.167.1", false],
    ["codex-cli 0.156.1", false],
    ["codex-cli 1.0.0", false],
    ["unknown", false],
  ])("for %s is %s", (version, expected) => {
    expect(supportsSessionMeshCodexWake(version)).toBe(expected);
  });
});

describe("finding Codex's daemon (ISS-14107)", () => {
  const found = {
    resolveBinary: () =>
      Promise.resolve({ path: "/bin/codex", source: "path" }),
    readVersion: () => Promise.resolve("codex-cli 0.167.2"),
    socketPath: "/home/.codex/app-server-control/app-server-control.sock",
    socketExists: () => true,
  };

  it("names the binary and the socket when Codex is installed, new enough, and its daemon's socket is there", async () => {
    expect(await resolveSessionMeshCodexDaemonTarget(found)).toEqual({
      codexPath: "/bin/codex",
      socketPath: found.socketPath,
    });
  });

  it.each([
    [
      "the codex binary is not found on the user's path",
      {
        resolveBinary: () =>
          Promise.resolve({ path: "codex", source: "fallback" }),
      },
    ],
    [
      "a configured codex binary is not runnable",
      {
        resolveBinary: () =>
          Promise.resolve({ path: "/x/codex", source: "override_invalid" }),
      },
    ],
    [
      "Codex is older than the verified version",
      {
        readVersion: () => Promise.resolve("codex-cli 0.167.1"),
      },
    ],
    [
      "the version cannot be read",
      {
        readVersion: () => Promise.reject(new Error("timed out")),
      },
    ],
    ["the daemon's socket is not there", { socketExists: () => false }],
  ])("names nothing when %s", async (_name, change) => {
    expect(
      await resolveSessionMeshCodexDaemonTarget({ ...found, ...change })
    ).toBeNull();
  });
});

describe("remembering where Codex's daemon is (ISS-14107)", () => {
  const target = { codexPath: "/bin/codex", socketPath: "/s.sock" };

  function cache(answers: (typeof target | null)[]) {
    let now = 0;
    const resolve = vi.fn(() => Promise.resolve(answers.shift() ?? null));
    const read = cacheSessionMeshCodexDaemonTarget(resolve, () => now);
    return {
      resolve,
      read,
      advance: (ms: number) => {
        now += ms;
      },
    };
  }

  it("looks again soon after finding no daemon, so one started after Desktop looked is found", async () => {
    const { resolve, read, advance } = cache([null, target]);

    const before = await read();
    advance(SESSION_MESH_CODEX_MISSING_TARGET_CACHE_MS);
    const inside = await read();
    advance(1);
    const after = await read();

    expect([before, inside, after]).toEqual([null, null, target]);
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(SESSION_MESH_CODEX_MISSING_TARGET_CACHE_MS).toBeLessThan(
      SESSION_MESH_CODEX_TARGET_CACHE_MS
    );
  });

  it("keeps a daemon it found for the longer time before looking again", async () => {
    const { resolve, read, advance } = cache([target, null]);

    await read();
    advance(SESSION_MESH_CODEX_TARGET_CACHE_MS);
    const inside = await read();
    advance(1);
    const after = await read();

    expect([inside, after]).toEqual([target, null]);
    expect(resolve).toHaveBeenCalledTimes(2);
  });
});
