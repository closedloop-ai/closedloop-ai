import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import {
  type AgentHookLifecycle,
  AgentHookListener,
} from "../src/main/agent-monitor/agent-monitor-listener.js";
import type { HookData } from "../src/main/dashboard/agent-dashboard-db-types.js";
import type { SessionMeshHookSink } from "../src/main/session-mesh/session-mesh-hook-contract.js";

const CAPTURE_PATH = "/api/hooks/event";
const MESH_PATH = "/api/session-mesh/hook";

const listeners: AgentHookListener[] = [];

afterEach(async () => {
  await Promise.all(listeners.splice(0).map((listener) => listener.stop()));
});

async function listen(onSessionMeshHookEvent?: SessionMeshHookSink) {
  const captured: { hookType: string; data: HookData }[] = [];
  const logs: string[] = [];
  const waiting: { match: string; found: () => void }[] = [];
  const logged = (match: string) =>
    new Promise<void>((found) => {
      waiting.push({ match, found });
    });
  const lifecycle: AgentHookLifecycle = {
    processEvent: (hookType, data) => {
      captured.push({ hookType, data });
      return true;
    },
  };
  const listener = new AgentHookListener({
    lifecycle,
    port: 0,
    log: (message) => {
      logs.push(message);
      for (const wait of waiting) {
        if (message.includes(wait.match)) {
          wait.found();
        }
      }
    },
    ...(onSessionMeshHookEvent ? { onSessionMeshHookEvent } : {}),
  });
  listeners.push(listener);
  await listener.start();
  const url = new URL(listener.getUrl() ?? "");
  return { listener, port: Number(url.port), captured, logs, logged };
}

function post(
  port: number,
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
  endBody = true
): Promise<{ status: number; body: unknown }> {
  const payload = JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path,
        method: "POST",
        headers: {
          "Content-Type": "text/plain",
          "Content-Length": Buffer.byteLength(payload) + (endBody ? 0 : 1),
          ...headers,
        },
      },
      (res) => {
        let raw = "";
        res.on("data", (chunk) => {
          raw += chunk;
        });
        res.on("end", () => {
          resolve({ status: res.statusCode ?? 0, body: JSON.parse(raw) });
          req.destroy();
        });
      }
    );
    req.on("error", reject);
    req.write(payload);
    if (endBody) {
      req.end();
    }
  });
}

const SESSION_START = {
  hook_type: "SessionStart",
  data: { session_id: "s1", cwd: "/repo" },
};

describe("the agent capture hook path refuses a browser (ISS-14141)", () => {
  it.each([
    ["an Origin header", { Origin: "https://evil.example" }],
    ["a Sec-Fetch-Site header", { "Sec-Fetch-Site": "cross-site" }],
  ])(
    "AC-1 AC-3 refuses a request with %s, as the Mesh paths do, before reading its body, and captures nothing",
    async (_name, headers) => {
      const { port, captured } = await listen();

      const unread = await post(
        port,
        CAPTURE_PATH,
        SESSION_START,
        headers,
        false
      );
      const read = await post(port, CAPTURE_PATH, SESSION_START, headers);
      const mesh = await post(
        port,
        MESH_PATH,
        { harness: "claude", ...SESSION_START },
        headers
      );

      expect(unread).toEqual({ status: 403, body: { ok: false } });
      expect(read).toEqual(mesh);
      expect(captured).toEqual([]);
    }
  );

  it("AC-3 still captures a hook-shaped request, which carries neither header", async () => {
    const { port, captured } = await listen();

    const res = await post(port, CAPTURE_PATH, SESSION_START);

    expect(res).toEqual({ status: 200, body: { ok: true } });
    expect(captured).toEqual([
      { hookType: "SessionStart", data: SESSION_START.data },
    ]);
  });
});

describe("a Session Mesh hook request the handler abandoned (ISS-14143 AC-3)", () => {
  function heldSink() {
    let release: () => void = () => undefined;
    const answered = new Promise<void>((resolve) => {
      release = resolve;
    });
    const sink: SessionMeshHookSink = async () => {
      await answered;
      return {};
    };
    return { sink, release };
  }

  function postAndAbandon(port: number, data: Record<string, unknown>) {
    const payload = JSON.stringify({
      harness: "claude",
      hook_type: "UserPromptSubmit",
      data,
    });
    return new Promise<void>((resolve) => {
      const req = http.request({
        hostname: "127.0.0.1",
        port,
        path: MESH_PATH,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(payload),
        },
      });
      req.on("error", () => undefined);
      req.end(payload, () => {
        setImmediate(() => {
          req.destroy();
          resolve();
        });
      });
    });
  }

  it("logs one line naming the hook type and the session", async () => {
    const { sink, release } = heldSink();
    const { port, logs, logged } = await listen(sink);
    const abandoned = logged("abandoned");

    await postAndAbandon(port, { session_id: "s1", prompt: "go" });
    await abandoned;
    release();

    expect(logs.filter((line) => line.includes("abandoned"))).toEqual([
      "session mesh hook listener: the handler abandoned UserPromptSubmit for session s1 before Desktop answered",
    ]);
  }, 10_000);

  it("logs nothing for a request Desktop answered", async () => {
    const { listener, port, logs } = await listen(() => Promise.resolve({}));

    const res = await post(port, MESH_PATH, {
      harness: "claude",
      hook_type: "UserPromptSubmit",
      data: { session_id: "s1", prompt: "go" },
    });
    await listener.stop();

    expect(res.status).toBe(200);
    expect(logs.filter((line) => line.includes("abandoned"))).toEqual([]);
  });
});
