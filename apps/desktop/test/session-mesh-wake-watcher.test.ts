import { spawn } from "node:child_process";
import { copyFileSync, mkdtempSync, writeFileSync } from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";

type Asked = { hook_type: string; data: Record<string, unknown> };
type Answer = { body: unknown; afterMs?: number };

async function watch(
  answers: Answer[],
  options: {
    harness?: string;
    input?: Record<string, unknown>;
    args?: string[];
  } = {}
) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "mesh-watcher-"));
  const handler = path.join(directory, "hook.cjs");
  copyFileSync(
    path.resolve("resources/hooks/session-mesh-hook-handler.js"),
    handler
  );
  writeFileSync(path.join(directory, "local-token"), "a".repeat(64));
  const asked: Asked[] = [];
  const server = http.createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      asked.push(JSON.parse(body));
      const answer = answers[asked.length - 1] ?? { body: { ok: false } };
      setTimeout(() => {
        response.setHeader("Content-Type", "application/json");
        response.end(JSON.stringify(answer.body));
      }, answer.afterMs ?? 0);
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const ended = await new Promise<{ code: number | null; stderr: string }>(
      (resolve, reject) => {
        const child = spawn(
          process.execPath,
          options.args
            ? [handler, ...options.args]
            : [handler, "AwaitWake", options.harness ?? "claude"],
          {
            env: {
              ...process.env,
              CLAUDE_DASHBOARD_PORT: String(
                (server.address() as AddressInfo).port
              ),
            },
          }
        );
        let stderr = "";
        child.stderr.on("data", (chunk) => {
          stderr += chunk;
        });
        child.once("error", reject);
        child.once("close", (code) => resolve({ code, stderr }));
        child.stdin.end(
          JSON.stringify(options.input ?? { session_id: "s1", cwd: "/repo" })
        );
      }
    );
    return { ...ended, asked };
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve()))
    );
  }
}

it("exits 2 with Desktop's text on stderr, which is what wakes the session, after asking once for its own session", async () => {
  const ended = await watch([{ body: { ok: true, wake: "the notice" } }], {
    input: {
      session_id: "s1",
      cwd: "/repo",
      hook_event_name: "FileChanged",
      file_path: "/wake/s1",
    },
  });

  expect(ended).toMatchObject({ code: 2, stderr: "the notice\n" });
  expect(ended.asked).toEqual([
    { harness: "claude", hook_type: "AwaitWake", data: { session_id: "s1" } },
  ]);
}, 20_000);

it.each([
  ["Desktop has nothing pending", { ok: true, release: true }],
  ["Desktop could not process it", { ok: false }],
  ["Mesh is off for the account", { ok: true, awaitContext: false }],
  ["the listener has no Mesh runtime", { ok: true, skipped: "unavailable" }],
  ["the answer has nothing in it", { ok: true }],
])(
  "exits 0 without waking anything, and does not ask again, when %s",
  async (_name, body) => {
    const ended = await watch([
      { body },
      { body: { ok: true, wake: "must not be reached" } },
    ]);

    expect(ended).toMatchObject({ code: 0, stderr: "" });
    expect(ended.asked).toHaveLength(1);
  },
  20_000
);

it.each([
  [
    "a hook that names a subagent",
    "claude",
    { session_id: "s1", agent_id: "sub-1" },
  ],
  ["a Codex session", "codex", { session_id: "s1" }],
  ["input with no session", "claude", { cwd: "/repo" }],
])(
  "asks Desktop nothing and exits 0 for %s",
  async (_name, harness, input) => {
    const ended = await watch([], { harness, input });

    expect(ended).toMatchObject({ code: 0, stderr: "", asked: [] });
  },
  20_000
);

it.each([
  ["with the wake argument", ["SessionStart", "claude", "async", "wake"], true],
  [
    "without it, as every install before waking runs it",
    ["SessionStart", "claude", "async"],
    undefined,
  ],
  [
    "for Codex, which is never woken",
    ["SessionStart", "codex", "async", "wake"],
    undefined,
  ],
])(
  "reports a session start as having armed its watch only %s",
  async (_name, args, armed) => {
    const ended = await watch([{ body: { ok: true, awaitContext: false } }], {
      args,
    });

    expect(ended.asked[0]).toMatchObject({ hook_type: "SessionStart" });
    expect(ended.asked[0]?.data.mesh_wake_armed).toBe(armed);
  },
  20_000
);
