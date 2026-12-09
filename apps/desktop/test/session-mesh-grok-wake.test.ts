import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { publishDesktopMainFeatureFlagAssignmentStore } from "../src/main/auth/desktop-feature-flag-assignment.js";
import {
  type GrokLeader,
  openGrokLeader,
} from "../src/main/session-mesh/session-mesh-grok-leader.js";
import {
  createSessionMeshGrokWake,
  resolveSessionMeshGrokLeaderTarget,
} from "../src/main/session-mesh/session-mesh-grok-wake.js";
import { enableGrokSessionCollection } from "./grok-session-fixtures.js";

const SESSION = "01a20eb8-ba3f-76d1-bd73-34c23a5c9380";
const CWD = "/work/project";
const NOTICE = "the fixed notice";

afterEach(() => {
  publishDesktopMainFeatureFlagAssignmentStore(null);
});

type Answers = Record<string, unknown | Error>;

function leaderWith(answers: Answers, pages: unknown[] = []) {
  const calls: { method: string; params: unknown }[] = [];
  const close = vi.fn();
  const answer = (method: string) => {
    const next = method === "session/list" ? pages.shift() : undefined;
    const value = next ?? answers[method];
    return value instanceof Error
      ? Promise.reject(value)
      : Promise.resolve(value);
  };
  const leader: GrokLeader = {
    request: (method, params) => {
      calls.push({ method, params });
      return answer(method);
    },
    submit: async (method, params) => {
      calls.push({ method, params });
      await answer(method);
    },
    close,
  };
  const wake = createSessionMeshGrokWake({
    open: () => Promise.resolve(leader),
    log: () => undefined,
  });
  return { wake, calls, close, methods: () => calls.map((c) => c.method) };
}

const listed = (cwd = CWD, sessionId = SESSION) => ({
  "session/list": { sessions: [{ sessionId, cwd }] },
});
const send = (
  wake: ReturnType<typeof leaderWith>["wake"],
  stillWanted?: () => boolean
) => wake.send({ threadId: SESSION, cwd: CWD, notice: NOTICE, stillWanted });

describe("sending a wake to a Grok session (ISS-13911)", () => {
  it("loads the listed session and prompts it with the notice as its only input", async () => {
    const { wake, calls, close } = leaderWith({
      ...listed(),
      "session/load": {},
    });

    expect(await send(wake)).toBe(true);
    expect(calls).toEqual([
      { method: "session/list", params: { cwd: CWD } },
      {
        method: "session/load",
        params: { sessionId: SESSION, cwd: CWD, mcpServers: [] },
      },
      {
        method: "session/prompt",
        params: {
          sessionId: SESSION,
          prompt: [{ type: "text", text: NOTICE }],
        },
      },
    ]);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("asks whether the wake is still wanted after loading and before prompting, and prompts nothing on no", async () => {
    const { wake, methods } = leaderWith({ ...listed(), "session/load": {} });

    expect(await send(wake, () => false)).toBe(false);
    expect(methods()).toEqual(["session/list", "session/load"]);
  });

  it("sends nothing to a session the leader does not list, or lists under another directory", async () => {
    const absent = leaderWith(listed(CWD, "another-session"));
    const elsewhere = leaderWith(listed("/elsewhere"));

    expect(await send(absent.wake)).toBe(false);
    expect(await send(elsewhere.wake)).toBe(false);
    expect(absent.methods()).toEqual(["session/list"]);
    expect(elsewhere.methods()).toEqual(["session/list"]);
  });

  it("follows the list's pages to find the session", async () => {
    const { wake, calls } = leaderWith({}, [
      {
        sessions: [{ sessionId: "other", cwd: CWD }],
        nextCursor: "page-2",
      },
      { sessions: [{ sessionId: SESSION, cwd: CWD }] },
    ]);

    expect(await wake.isLoaded(SESSION, CWD)).toBe(true);
    expect(calls.map((call) => call.params)).toEqual([
      { cwd: CWD },
      { cwd: CWD, cursor: "page-2" },
    ]);
  });

  it("reports no wake when the leader refuses the load or the prompt, and closes the connection", async () => {
    const refusedLoad = leaderWith({
      ...listed(),
      "session/load": new Error("Path not found."),
    });
    const refusedPrompt = leaderWith({
      ...listed(),
      "session/load": {},
      "session/prompt": new Error("busy"),
    });

    expect(await send(refusedLoad.wake)).toBe(false);
    expect(refusedLoad.methods()).not.toContain("session/prompt");
    expect(await send(refusedPrompt.wake)).toBe(false);
    expect(refusedLoad.close).toHaveBeenCalledTimes(1);
    expect(refusedPrompt.close).toHaveBeenCalledTimes(1);
  });

  it("is never a candidate without a directory, or when no leader can be reached", async () => {
    const { wake, methods } = leaderWith(listed());
    const unreachable = createSessionMeshGrokWake({
      open: () => Promise.resolve(null),
      log: () => undefined,
    });

    expect(await wake.isLoaded(SESSION)).toBe(false);
    expect(methods()).toEqual([]);
    expect(await unreachable.isLoaded(SESSION, CWD)).toBe(false);
    expect(
      await unreachable.send({ threadId: SESSION, cwd: CWD, notice: NOTICE })
    ).toBe(false);
  });
});

describe("finding Grok's leader (ISS-13911)", () => {
  const target = (
    overrides: Partial<Parameters<typeof resolveSessionMeshGrokLeaderTarget>[0]>
  ) => {
    const resolveBinary = vi.fn(() =>
      Promise.resolve({ path: "/bin/grok", source: "login_shell" })
    );
    return {
      resolveBinary,
      found: resolveSessionMeshGrokLeaderTarget({
        resolveBinary,
        readVersion: () => Promise.resolve("grok 1.0.70 (f50904eaee6c)\n"),
        socketPath: "/home/.grok/leader.sock",
        socketExists: () => true,
        ...overrides,
      }),
    };
  };

  it("finds the leader on a verified Grok with its socket there, while the Grok key is on", async () => {
    await enableGrokSessionCollection();

    expect(await target({}).found).toEqual({
      grokPath: "/bin/grok",
      socketPath: "/home/.grok/leader.sock",
    });
  });

  it("with the Grok key off, finds nothing and does not look for the binary", async () => {
    const { found, resolveBinary } = target({});

    expect(await found).toBeNull();
    expect(resolveBinary).not.toHaveBeenCalled();
  });

  it("never starts a leader: no socket, an older Grok or no binary finds nothing", async () => {
    await enableGrokSessionCollection();

    expect(await target({ socketExists: () => false }).found).toBeNull();
    expect(
      await target({
        readVersion: () => Promise.resolve("grok 1.0.69 (abc)\n"),
      }).found
    ).toBeNull();
    expect(
      await target({
        resolveBinary: vi.fn(() =>
          Promise.resolve({ path: "grok", source: "fallback" })
        ),
      }).found
    ).toBeNull();
  });
});

describe("the Grok leader connection (ISS-13911)", () => {
  let directory: string | undefined;
  afterEach(() => {
    if (directory) {
      rmSync(directory, { recursive: true, force: true });
    }
    directory = undefined;
  });

  function fakeGrok(): string {
    directory = mkdtempSync(path.join(os.tmpdir(), "mesh-grok-leader-"));
    const file = path.join(directory, "grok");
    writeFileSync(
      file,
      `#!${process.execPath}
const args = process.argv.slice(2).join(" ");
const out = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let i;
  while ((i = buffer.indexOf("\\n")) >= 0) {
    const m = JSON.parse(buffer.slice(0, i));
    buffer = buffer.slice(i + 1);
    if (m.method === "initialize") {
      out({ jsonrpc: "2.0", id: "leader-1", method: "session/request_permission", params: {} });
      out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: 1 } });
    } else if (m.method === "session/list") {
      out({ jsonrpc: "2.0", method: "session/update", params: {} });
      out({ jsonrpc: "2.0", id: m.id, result: { sessions: [{ sessionId: "s1", cwd: "/w" }], args } });
    } else if (m.method === "session/load") {
      out({ jsonrpc: "2.0", id: m.id, error: { code: -32603, message: "Path not found." } });
    }
  }
});
`
    );
    chmodSync(file, 0o755);
    return file;
  }

  it("speaks to the leader on the named socket, settles answers, refusals and an unanswered prompt", async () => {
    const leader = await openGrokLeader({
      grokPath: fakeGrok(),
      socketPath: "/tmp/leader.sock",
      connectTimeoutMs: 10_000,
      requestTimeoutMs: 10_000,
    });
    if (!leader) {
      throw new Error("the stand-in leader did not connect");
    }
    try {
      expect(await leader.request("session/list", { cwd: "/w" })).toEqual({
        sessions: [{ sessionId: "s1", cwd: "/w" }],
        args: "agent --leader --leader-socket /tmp/leader.sock stdio",
      });
      await expect(leader.request("session/load", {})).rejects.toThrow();
      await expect(
        leader.submit("session/prompt", {}, 50)
      ).resolves.toBeUndefined();
    } finally {
      leader.close();
    }
  }, 20_000);

  it("is null when the client cannot start", async () => {
    expect(
      await openGrokLeader({
        grokPath: path.join(os.tmpdir(), "no-such-grok-binary"),
        socketPath: "/tmp/leader.sock",
        connectTimeoutMs: 5000,
        requestTimeoutMs: 5000,
      })
    ).toBeNull();
  }, 10_000);
});
