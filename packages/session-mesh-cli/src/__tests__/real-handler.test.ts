import { spawn } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import os from "node:os";
import path from "node:path";
import { sessionMeshToolSkillCommandParagraph } from "@repo/api/src/types/session-mesh-copy";
import type { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import {
  SESSION_MESH_CAPABILITIES_FILENAME,
  SESSION_MESH_COMMAND_OPERATIONS,
  SESSION_MESH_HANDLER_FILENAME,
  SESSION_MESH_HANDLER_RESPONSE_LOST_ERRORS,
  SESSION_MESH_RUNTIME_MARKER,
  SESSION_MESH_TOOL_FILENAME,
  SessionMeshCommandOperation,
  SessionMeshCommandPrincipal,
  sessionMeshToolCommand,
} from "@repo/api/src/types/session-mesh-local";
import { build } from "tsup";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { z } from "zod";
import tsupConfig from "../../tsup.config.js";
import { MeshExitCode, MeshToolErrorCode } from "../exit-codes.js";
import { runMeshCli } from "../run.js";
import { parseJsonOutput } from "./mesh-fixture.js";

const SHIPPED_HANDLER = path.resolve(
  import.meta.dirname,
  "../../../../apps/desktop/resources/hooks",
  SESSION_MESH_HANDLER_FILENAME
);
const TOKEN = "local-token-for-test";

const received = z.object({
  harness: z.string(),
  hook_type: z.string(),
  data: z.record(z.string(), z.unknown()),
});

type Request = {
  url: string | undefined;
  headers: IncomingHttpHeaders;
  body: z.infer<typeof received>;
};

let root: string;
let directory: string;
let workDir: string;
let server: Server;
let requests: Request[];
let answer: unknown;
const NOT_JSON = Symbol("not json");
const BREAK_OFF = Symbol("break off");

beforeEach(async () => {
  root = realpathSync(
    mkdtempSync(path.join(os.tmpdir(), "mesh-real-handler-"))
  );
  directory = path.join(root, "session-mesh");
  workDir = path.join(root, "work");
  mkdirSync(directory);
  mkdirSync(workDir);
  copyFileSync(
    SHIPPED_HANDLER,
    path.join(directory, SESSION_MESH_HANDLER_FILENAME)
  );
  writeFileSync(path.join(directory, "local-token"), `${TOKEN}\n`);
  writeFileSync(
    path.join(directory, SESSION_MESH_CAPABILITIES_FILENAME),
    JSON.stringify({
      schemaVersion: 1,
      operations: [...SESSION_MESH_COMMAND_OPERATIONS],
      principals: [SessionMeshCommandPrincipal.Person],
    })
  );
  writeFileSync(
    path.join(directory, SESSION_MESH_RUNTIME_MARKER),
    `${process.pid}\nhash\n`
  );
  requests = [];
  answer = { ok: true, commandResult: { messages: [] } };
  server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      requests.push({
        url: request.url,
        headers: request.headers,
        body: received.parse(JSON.parse(body)),
      });
      if (answer === null) {
        return;
      }
      response.setHeader("Content-Type", "application/json");
      if (answer === NOT_JSON) {
        response.end("not json");
        return;
      }
      if (answer === BREAK_OFF) {
        response.write('{"ok":true,"commandResult":');
        setTimeout(() => response.socket?.destroy(), 20);
        return;
      }
      response.end(JSON.stringify(answer));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
});

afterEach(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  rmSync(root, { recursive: true, force: true });
});

function run(argv: string[], env: NodeJS.ProcessEnv) {
  const { port } = z.object({ port: z.number() }).parse(server.address());
  return runMeshCli(argv, {
    env: { ...env, CLAUDE_DASHBOARD_PORT: String(port) },
    cwd: workDir,
    platform: process.platform,
    homeDir: root,
    toolDirectory: directory,
    execPath: process.execPath,
    version: "0.0.0",
  });
}

describe("AC-002 AC-010 the tool reaches Desktop only through the shipped handler", () => {
  it("delivers the command the old skill text delivers, with the handler's token and the shell's session", async () => {
    const result = await run(["inbox", "--json"], {
      CLAUDE_CODE_SESSION_ID: "session-1",
    });
    expect(result.exitCode).toBe(MeshExitCode.Ok);
    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request?.url).toBe("/api/session-mesh/hook");
    expect(request?.headers["x-session-mesh-token"]).toBe(TOKEN);
    expect(request?.body).toEqual({
      harness: "claude",
      hook_type: "MeshCommand",
      data: {
        operation: SessionMeshCommandOperation.Fetch,
        payload: {},
        agentId: "claude:session-1",
        sessionId: "session-1",
        cwd: workDir,
      },
    });
    expect(parseJsonOutput(result.stdout)).toEqual({
      ok: true,
      operation: SessionMeshCommandOperation.Fetch,
      result: { messages: [] },
      complete: true,
    });
  });

  it("sends a Codex command to the Codex route", async () => {
    await run(["claims"], { CODEX_THREAD_ID: "thread-1" });
    expect(requests[0]?.url).toBe("/api/session-mesh/codex-hook");
    expect(requests[0]?.body.data).toMatchObject({
      agentId: "codex:thread-1",
      sessionId: "thread-1",
    });
  });

  it("carries the person principal with no session identity from a terminal", async () => {
    await run(["inbox"], {});
    expect(requests[0]?.body.data).toEqual({
      principal: SessionMeshCommandPrincipal.Person,
      operation: SessionMeshCommandOperation.Fetch,
      payload: {},
    });
  });

  it("passes Desktop's refusal sentence through", async () => {
    answer = { ok: false, error: "Session Mesh disabled by server assignment" };
    const result = await run(["inbox"], { CLAUDE_CODE_SESSION_ID: "s" });
    expect(result.exitCode).toBe(MeshExitCode.Refused);
    expect(result.stderr).toBe("Session Mesh disabled by server assignment\n");
  });
});

describe("AC-003 the shipped handler's own timeout is retried with the same key", () => {
  it("retries a send Desktop never answers, keeps the key, and exits 75", async () => {
    answer = null;
    const result = await runMeshCli(
      [
        "send",
        "--kind",
        "request",
        "--summary",
        "x",
        "--to",
        "claude:a",
        "--json",
      ],
      {
        env: {
          CLAUDE_CODE_SESSION_ID: "s",
          CLAUDE_DASHBOARD_PORT: String(port()),
        },
        cwd: workDir,
        platform: process.platform,
        homeDir: root,
        toolDirectory: directory,
        execPath: process.execPath,
        version: "0.0.0",
        newKey: () => "key-timeout",
        pause: () => Promise.resolve(),
      }
    );
    expect(result.exitCode).toBe(MeshExitCode.OutcomeUnknown);
    expect(requests.map((request) => request.body.data.payload)).toEqual(
      Array.from({ length: 3 }, () => ({
        kind: "request",
        summary: "x",
        recipientAgentIds: ["claude:a"],
        idempotencyKey: "key-timeout",
      }))
    );
    expect(parseJsonOutput(result.stdout)).toMatchObject({
      ok: false,
      idempotencyKey: "key-timeout",
      error: { code: MeshToolErrorCode.OutcomeUnknown },
    });
  }, 40_000);
});

describe("AC-003 a refused publication in the shipped handler's envelope is a failure (PR #9940 review)", () => {
  it("accepted: false inside ok: true exits 1 with the key and is not retried", async () => {
    const commandResult = {
      queued: false,
      accepted: false,
      idempotencyKey: "key-refused",
      refusal: { status: 409 },
    };
    answer = { ok: true, commandResult };
    const result = await runMeshCli(
      [
        "send",
        "--kind",
        "request",
        "--summary",
        "x",
        "--to",
        "claude:a",
        "--json",
      ],
      {
        env: {
          CLAUDE_CODE_SESSION_ID: "s",
          CLAUDE_DASHBOARD_PORT: String(port()),
        },
        cwd: workDir,
        platform: process.platform,
        homeDir: root,
        toolDirectory: directory,
        execPath: process.execPath,
        version: "0.0.0",
        newKey: () => "key-refused",
        pause: () => Promise.resolve(),
      }
    );
    expect(result.exitCode).toBe(MeshExitCode.Refused);
    expect(requests).toHaveLength(1);
    expect(parseJsonOutput(result.stdout)).toEqual({
      ok: false,
      operation: SessionMeshCommandOperation.Publish,
      result: commandResult,
      idempotencyKey: "key-refused",
      error: { code: MeshToolErrorCode.DesktopRefused },
    });
  });
});

describe("AC-007 the built tool runs the exact command the managed skill writes", () => {
  let built: string;
  let outDir: string;
  beforeAll(async () => {
    outDir = mkdtempSync(path.join(os.tmpdir(), "mesh-built-"));
    await build({ ...tsupConfig, outDir, clean: false, silent: true });
    built = path.join(outDir, SESSION_MESH_TOOL_FILENAME);
  }, 60_000);
  afterAll(() => {
    rmSync(outDir, { recursive: true, force: true });
  });

  function skillCommandLine(tool: string, harness: SessionMeshHarness) {
    const paragraph = sessionMeshToolSkillCommandParagraph(
      sessionMeshToolCommand(process.execPath, tool, harness)
    );
    const line = SKILL_COMMAND_LINE.exec(paragraph)?.[1];
    if (!line) {
      throw new Error("the skill text has no command line");
    }
    return line;
  }

  it.each([
    [
      "claude",
      { CLAUDE_CODE_SESSION_ID: "session-1" },
      "/api/session-mesh/hook",
      "claude:session-1",
    ],
    [
      "codex",
      { CODEX_THREAD_ID: "thread-1" },
      "/api/session-mesh/codex-hook",
      "codex:thread-1",
    ],
    [
      "grok",
      { GROK_SESSION_ID: "grok-1" },
      "/api/session-mesh/grok-hook",
      "grok:grok-1",
    ],
  ] as const)(
    "%s: list and inbox through the skill's command line",
    async (harness, sessionEnv, route, agentId) => {
      const tool = path.join(directory, SESSION_MESH_TOOL_FILENAME);
      copyFileSync(built, tool);
      const list = skillCommandLine(tool, harness);
      answer = { ok: true, commandResult: { agents: [], messages: [] } };
      for (const line of [list, list.replace(LIST_SUFFIX, " inbox --json")]) {
        const child = await runShell(line, {
          PATH: process.env.PATH,
          HOME: root,
          CLAUDE_DASHBOARD_PORT: String(port()),
          ...sessionEnv,
        });
        expect(child.status).toBe(MeshExitCode.Ok);
        expect(parseJsonOutput(child.stdout)).toMatchObject({
          ok: true,
          complete: true,
        });
      }
      expect(requests.map((request) => request.url)).toEqual([route, route]);
      expect(requests.map((request) => request.body.data.operation)).toEqual([
        SessionMeshCommandOperation.List,
        SessionMeshCommandOperation.Fetch,
      ]);
      expect(requests[0]?.body.data).toMatchObject({ agentId, cwd: workDir });
    },
    40_000
  );
});

const SKILL_COMMAND_LINE = /^`(.+ list --json)`$/m;
const LIST_SUFFIX = / list --json$/;

function port(): number {
  return z.object({ port: z.number() }).parse(server.address()).port;
}

function runShell(
  line: string,
  env: NodeJS.ProcessEnv
): Promise<{ status: number | null; stdout: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn("/bin/sh", ["-c", line], { cwd: workDir, env });
    let stdout = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      stdout += chunk;
    });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout }));
  });
}

describe("AC-010 AC-006 the skill's command in a shell with no session, and handler transport failures", () => {
  function runTool(argv: string[], env: NodeJS.ProcessEnv, port: number) {
    return runMeshCli(argv, {
      env: { ...env, CLAUDE_DASHBOARD_PORT: String(port) },
      cwd: workDir,
      platform: process.platform,
      homeDir: root,
      toolDirectory: directory,
      execPath: process.execPath,
      version: "0.0.0",
    });
  }

  it("with --harness and no session variable, sends no principal and surfaces Desktop's refusal", async () => {
    answer = {
      ok: false,
      error:
        "Mesh commands require this harness's locally registered session in the current account",
    };
    const result = await runTool(["--harness", "claude", "inbox"], {}, port());
    expect(requests[0]?.body.data).toEqual({
      operation: SessionMeshCommandOperation.Fetch,
      payload: {},
    });
    expect(result.exitCode).toBe(MeshExitCode.Refused);
  });

  it("no listener on the port exits 3, nothing sent", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) =>
      closed.listen(0, "127.0.0.1", resolve)
    );
    const closedPort = z
      .object({ port: z.number() })
      .parse(closed.address()).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));
    const result = await runTool(
      ["inbox", "--json"],
      { CLAUDE_CODE_SESSION_ID: "s" },
      closedPort
    );
    expect(result.exitCode).toBe(MeshExitCode.DesktopUnavailable);
    expect(parseJsonOutput(result.stdout).error).toMatchObject({
      code: MeshToolErrorCode.RuntimeNotLive,
    });
  });

  it("a handler with no local token exits 3, nothing sent", async () => {
    rmSync(path.join(directory, "local-token"));
    const result = await runTool(
      ["inbox", "--json"],
      { CLAUDE_CODE_SESSION_ID: "s" },
      port()
    );
    expect(result.exitCode).toBe(MeshExitCode.DesktopUnavailable);
    expect(requests).toEqual([]);
    expect(parseJsonOutput(result.stdout).error).toMatchObject({
      code: MeshToolErrorCode.HandlerUnavailable,
    });
  });
});

describe("AC-003 a publish whose answer was lost is retried with its key, against the shipped handler", () => {
  it.each([
    ["Invalid Desktop response", NOT_JSON],
    ["Desktop Mesh response interrupted", BREAK_OFF],
  ] as const)(
    "%s: three attempts, one key, exit 75",
    async (sentence, mode) => {
      answer = mode;
      const result = await runMeshCli(
        [
          "send",
          "--kind",
          "request",
          "--summary",
          "x",
          "--to",
          "claude:a",
          "--json",
        ],
        {
          env: {
            CLAUDE_CODE_SESSION_ID: "s",
            CLAUDE_DASHBOARD_PORT: String(port()),
          },
          cwd: workDir,
          platform: process.platform,
          homeDir: root,
          toolDirectory: directory,
          execPath: process.execPath,
          version: "0.0.0",
          newKey: () => "key-lost",
          pause: () => Promise.resolve(),
        }
      );
      expect(SESSION_MESH_HANDLER_RESPONSE_LOST_ERRORS).toContain(sentence);
      expect(result.exitCode).toBe(MeshExitCode.OutcomeUnknown);
      expect(requests.map((request) => request.body.data.payload)).toEqual(
        Array.from({ length: 3 }, () => ({
          kind: "request",
          summary: "x",
          recipientAgentIds: ["claude:a"],
          idempotencyKey: "key-lost",
        }))
      );
    },
    40_000
  );

  it("a read whose answer was not JSON passes the handler's sentence through once", async () => {
    answer = NOT_JSON;
    const result = await runMeshCli(["claims"], {
      env: {
        CLAUDE_CODE_SESSION_ID: "s",
        CLAUDE_DASHBOARD_PORT: String(port()),
      },
      cwd: workDir,
      platform: process.platform,
      homeDir: root,
      toolDirectory: directory,
      execPath: process.execPath,
      version: "0.0.0",
    });
    expect(result.exitCode).toBe(MeshExitCode.Refused);
    expect(result.stderr).toBe("Invalid Desktop response\n");
    expect(requests).toHaveLength(1);
  });
});
