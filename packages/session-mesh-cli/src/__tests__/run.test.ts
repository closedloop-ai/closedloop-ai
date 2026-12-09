import { readFileSync } from "node:fs";
import path from "node:path";
import {
  SESSION_MESH_TOOL_GAP_MESSAGES,
  SESSION_MESH_TOOL_HELP,
} from "@repo/api/src/types/session-mesh-copy";
import { SessionMeshHarness } from "@repo/api/src/types/session-mesh-harness";
import {
  SESSION_MESH_COMMAND_OPERATIONS,
  SESSION_MESH_HANDLER_LISTENER_UNAVAILABLE_ERROR,
  SESSION_MESH_HANDLER_NO_TOKEN_ERROR,
  SESSION_MESH_TOOL_FILENAME,
  SessionMeshCommandOperation,
  SessionMeshCommandPrincipal,
} from "@repo/api/src/types/session-mesh-local";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { MESH_COMMANDS } from "../commands.js";
import { MeshExitCode, MeshToolErrorCode } from "../exit-codes.js";
import { avoidanceCommandCases } from "./avoidance-command-cases.test-fixtures";
import {
  type MeshFixture,
  meshFixture,
  parseJsonOutput,
} from "./mesh-fixture.js";

let fixture: MeshFixture;
beforeEach(() => {
  fixture = meshFixture();
});
afterEach(() => {
  fixture.cleanup();
});

describe("AC-001 AC-011 a command for every Mesh operation", () => {
  const cases: [string[], string, Record<string, unknown>][] = [
    [
      ["list", "--repository", "acme/app"],
      SessionMeshCommandOperation.List,
      { repository: "acme/app" },
    ],
    [["inbox"], SessionMeshCommandOperation.Fetch, {}],
    [["fetch"], SessionMeshCommandOperation.Fetch, {}],
    [
      ["read", "6f1c2d4e-0000-4000-8000-000000000001"],
      SessionMeshCommandOperation.Fetch,
      { messageId: "6f1c2d4e-0000-4000-8000-000000000001" },
    ],
    [
      [
        "send",
        "--kind",
        "discovery",
        "--summary",
        "found it",
        "--to",
        "claude:a",
        "--to",
        "codex:b",
        "--expires-in",
        "600",
      ],
      SessionMeshCommandOperation.Publish,
      {
        kind: "discovery",
        summary: "found it",
        recipientAgentIds: ["claude:a", "codex:b"],
        expiresInSeconds: 600,
        idempotencyKey: "key-1",
      },
    ],
    [
      ["publish", "--kind", "blocker", "--summary", "stuck"],
      SessionMeshCommandOperation.Publish,
      { kind: "blocker", summary: "stuck", idempotencyKey: "key-1" },
    ],
    [
      ["reply", "m-1", "--to", "claude:a", "--summary", "thanks"],
      SessionMeshCommandOperation.Reply,
      {
        replyToMessageId: "m-1",
        recipientAgentIds: ["claude:a"],
        summary: "thanks",
        idempotencyKey: "key-1",
      },
    ],
    [
      ["status", "m-1"],
      SessionMeshCommandOperation.Status,
      { messageId: "m-1" },
    ],
    [
      ["status", "--key", "k-9"],
      SessionMeshCommandOperation.Status,
      { idempotencyKey: "k-9" },
    ],
    [["claims"], SessionMeshCommandOperation.Claims, {}],
    [
      ["withdraw", "m-1", "m-2"],
      SessionMeshCommandOperation.Withdraw,
      { messageIds: ["m-1", "m-2"] },
    ],
    [["ack", "m-1"], SessionMeshCommandOperation.Ack, { messageId: "m-1" }],
    [
      ["hold", "m-1", "--reason", "later"],
      SessionMeshCommandOperation.Hold,
      { messageId: "m-1", reason: "later" },
    ],
    [
      ["refuse", "m-1"],
      SessionMeshCommandOperation.Refuse,
      { messageId: "m-1" },
    ],
    [
      ["dismiss", "m-1"],
      SessionMeshCommandOperation.Dismiss,
      { messageId: "m-1" },
    ],
    [["mute"], SessionMeshCommandOperation.Mute, { muted: true }],
    [
      ["mute", "--off", "--digest-only"],
      SessionMeshCommandOperation.Mute,
      { muted: false, digestOnly: true },
    ],
    [
      ["subscribe", "--digest-only"],
      SessionMeshCommandOperation.Subscribe,
      { digestOnly: true },
    ],
    [["unsubscribe"], SessionMeshCommandOperation.Unsubscribe, {}],
    [["wake"], SessionMeshCommandOperation.Wake, {}],
    [["wake", "on"], SessionMeshCommandOperation.Wake, { enabled: true }],
    [["wake", "off"], SessionMeshCommandOperation.Wake, { enabled: false }],
    [["context"], SessionMeshCommandOperation.Context, {}],
    ...avoidanceCommandCases,
    [
      [
        "feedback",
        "m-1",
        "--kind",
        "useful",
        "--rationale",
        "saved a rebase",
        "--time-saved-minutes",
        "15",
        "--cost-saved-usd",
        "0",
      ],
      SessionMeshCommandOperation.Feedback,
      {
        messageId: "m-1",
        kind: "useful",
        rationale: "saved a rebase",
        estimatedTimeSavedMinutes: 15,
        estimatedCostSavedUsd: 0,
        idempotencyKey: "key-1",
      },
    ],
  ];

  it.each(cases)(
    "%j sends its operation and payload",
    async (argv, operation, payload) => {
      const result = await fixture.run([...argv, "--json"]);
      expect(result.exitCode).toBe(MeshExitCode.Ok);
      const [call] = fixture.calls();
      expect(call?.input.operation).toBe(operation);
      expect(call?.input.payload).toEqual(payload);
    }
  );

  it("covers every operation Desktop accepts", () => {
    const covered = new Set(cases.map(([, operation]) => operation));
    expect([...covered].sort()).toEqual(
      [...SESSION_MESH_COMMAND_OPERATIONS].sort()
    );
  });

  it("has, for every operation, a command that sends it", () => {
    const sent = new Set(
      [...MESH_COMMANDS.values()].map((spec) => spec.operation)
    );
    expect([...sent].sort()).toEqual(
      [...SESSION_MESH_COMMAND_OPERATIONS].sort()
    );
  });
});

describe("AC-002 every command is one run of the shipped handler", () => {
  it("runs the handler as MeshCommand with the harness, the caller's cwd and env, and the command on stdin", async () => {
    await fixture.run(["claims", "--agent-id", "claude:sub-1"]);
    const [call] = fixture.calls();
    expect(call?.argv).toEqual(["MeshCommand", "claude"]);
    expect(call?.cwd).toBe(fixture.cwd);
    expect(call?.cwd).not.toBe(fixture.directory);
    expect(call?.claudeSession).toBe("session-1");
    expect(call?.input).toEqual({
      agentId: "claude:sub-1",
      operation: SessionMeshCommandOperation.Claims,
      payload: {},
    });
  });

  it("picks codex from CODEX_THREAD_ID and honors --harness", async () => {
    await fixture.run(["claims"], { env: { CODEX_THREAD_ID: "t-1" } });
    await fixture.run(["claims", "--harness", "claude"], {
      env: { CODEX_THREAD_ID: "t-1", CLAUDE_CODE_SESSION_ID: "s" },
    });
    expect(fixture.calls().map((call) => call.argv[1])).toEqual([
      "codex",
      "claude",
    ]);
  });

  it("picks grok from GROK_SESSION_ID", async () => {
    await fixture.run(["claims"], {
      env: { GROK_SESSION_ID: "g-1", CODEX_THREAD_ID: "t-1" },
    });
    expect(fixture.calls().map((call) => call.argv[1])).toEqual([
      SessionMeshHarness.Grok,
    ]);
  });

  it("refuses an unknown --harness before anything runs", async () => {
    const result = await fixture.run(["claims", "--harness", "gemini"]);
    expect(result.exitCode).toBe(MeshExitCode.Usage);
    expect(fixture.calls()).toEqual([]);
  });

  it("passes Desktop's refusal through with exit 1", async () => {
    fixture.respond({
      ok: false,
      error: "Session Mesh requires Desktop to be signed in",
    });
    const result = await fixture.run(["claims", "--json"]);
    expect(result.exitCode).toBe(MeshExitCode.Refused);
    expect(parseJsonOutput(result.stdout).error).toEqual({
      code: MeshToolErrorCode.DesktopRefused,
      message: "Session Mesh requires Desktop to be signed in",
    });
  });

  it("reports a handler that cannot be started as Desktop unavailable", async () => {
    const result = await fixture.run(["claims", "--json"], {
      execPath: `${fixture.home}/no-such-node`,
    });
    expect(result.exitCode).toBe(MeshExitCode.DesktopUnavailable);
    expect(parseJsonOutput(result.stdout).error).toEqual({
      code: MeshToolErrorCode.HandlerUnavailable,
      message: SESSION_MESH_TOOL_GAP_MESSAGES.handlerUnavailable,
    });
  });
});

describe("AC-003 publications carry one key across retries", () => {
  it("retries an unknown outcome with the same key and returns the stored result", async () => {
    fixture.respond(
      {
        ok: true,
        commandResult: { resultUnknown: true, idempotencyKey: "key-1" },
      },
      { ok: false, error: "Desktop Mesh listener timed out" },
      { ok: true, commandResult: { messageId: "m-1", delivered: true } }
    );
    const result = await fixture.run([
      "send",
      "--kind",
      "discovery",
      "--summary",
      "x",
      "--to",
      "claude:a",
      "--json",
    ]);
    expect(result.exitCode).toBe(MeshExitCode.Ok);
    const keys = fixture
      .calls()
      .map((call) => call.input.payload.idempotencyKey);
    expect(keys).toEqual(["key-1", "key-1", "key-1"]);
    expect(parseJsonOutput(result.stdout)).toMatchObject({
      ok: true,
      idempotencyKey: "key-1",
      result: { messageId: "m-1", delivered: true },
    });
  });

  it("stops after two retries, prints the key and exits 75", async () => {
    fixture.respond({ ok: false, error: "Desktop Mesh hook deadline reached" });
    const result = await fixture.run([
      "reply",
      "m-1",
      "--to",
      "claude:a",
      "--summary",
      "x",
    ]);
    expect(result.exitCode).toBe(MeshExitCode.OutcomeUnknown);
    expect(fixture.calls()).toHaveLength(3);
    expect(result.stderr).toContain("--idempotency-key key-1");
    expect(result.stdout).toContain("idempotencyKey: key-1");
  });

  it("never retries a refusal", async () => {
    fixture.respond({
      ok: false,
      error: "Unknown Mesh command field: recipients",
    });
    const result = await fixture.run([
      "feedback",
      "m-1",
      "--kind",
      "useful",
      "--rationale",
      "r",
    ]);
    expect(result.exitCode).toBe(MeshExitCode.Refused);
    expect(fixture.calls()).toHaveLength(1);
  });

  it("resumes with --idempotency-key instead of a new key", async () => {
    await fixture.run([
      "send",
      "--kind",
      "claim",
      "--summary",
      "x",
      "--to",
      "a",
      "--idempotency-key",
      "old-key",
    ]);
    expect(fixture.calls()[0]?.input.payload.idempotencyKey).toBe("old-key");
  });

  it("makes a fresh key per invocation when none is given", async () => {
    let n = 0;
    const newKey = () => `fresh-${++n}`;
    await fixture.run(
      ["send", "--kind", "claim", "--summary", "x", "--to", "a"],
      { newKey }
    );
    await fixture.run(
      ["send", "--kind", "claim", "--summary", "x", "--to", "a"],
      { newKey }
    );
    expect(
      fixture.calls().map((call) => call.input.payload.idempotencyKey)
    ).toEqual(["fresh-1", "fresh-2"]);
  });
});

describe("AC-004 lists follow cursors", () => {
  it("walks list pages with the same repository filter and reports complete", async () => {
    fixture.respond(
      {
        ok: true,
        commandResult: { agents: [{ agentId: "a" }], nextCursor: "c2" },
      },
      { ok: true, commandResult: { agents: [{ agentId: "b" }] } }
    );
    const result = await fixture.run([
      "list",
      "--repository",
      "acme/app",
      "--json",
    ]);
    expect(fixture.calls().map((call) => call.input.payload)).toEqual([
      { repository: "acme/app" },
      { repository: "acme/app", cursor: "c2" },
    ]);
    expect(parseJsonOutput(result.stdout)).toEqual({
      ok: true,
      operation: SessionMeshCommandOperation.List,
      result: { agents: [{ agentId: "a" }, { agentId: "b" }] },
      complete: true,
    });
  });

  it.each([
    ["inbox", "messages"],
    ["claims", "claims"],
  ])("walks %s pages, concatenating %s", async (command, items) => {
    fixture.respond(
      { ok: true, commandResult: { [items]: [1], nextCursor: "c2" } },
      { ok: true, commandResult: { [items]: [2] } }
    );
    const result = await fixture.run([command, "--json"]);
    expect(parseJsonOutput(result.stdout)).toMatchObject({
      result: { [items]: [1, 2] },
      complete: true,
    });
  });

  it("says a capped walk is incomplete and where to continue", async () => {
    fixture.respond({
      ok: true,
      commandResult: { agents: [1], nextCursor: "c2" },
    });
    const json = await fixture.run(["list", "--max-pages", "1", "--json"]);
    expect(parseJsonOutput(json.stdout)).toMatchObject({
      ok: true,
      complete: false,
      nextCursor: "c2",
    });
    const human = await fixture.run(["list", "--max-pages", "1"]);
    expect(human.stderr).toBe(
      "Stopped after 1 pages. Continue with --cursor 'c2'.\n"
    );
    expect(human.stdout).toContain("complete: false");
  });

  it("returns what it has with complete:false when a later page fails", async () => {
    fixture.respond(
      { ok: true, commandResult: { messages: [1], nextCursor: "c2" } },
      { ok: false, error: "Session Mesh disabled by server assignment" }
    );
    const result = await fixture.run(["inbox", "--json"]);
    expect(result.exitCode).toBe(MeshExitCode.Refused);
    expect(parseJsonOutput(result.stdout)).toMatchObject({
      ok: false,
      complete: false,
      nextCursor: "c2",
      result: { messages: [1] },
    });
  });

  it("walks context's roster and inbox cursors independently", async () => {
    fixture.respond(
      {
        ok: true,
        commandResult: {
          currentAgentId: "me",
          roster: ["r1"],
          inbox: ["i1"],
          nextRosterCursor: "r2",
          nextInboxCursor: "i2",
        },
      },
      {
        ok: true,
        commandResult: {
          currentAgentId: "me",
          roster: ["r2"],
          inbox: ["i2"],
          nextInboxCursor: "i3",
        },
      },
      {
        ok: true,
        commandResult: { currentAgentId: "me", roster: ["r1"], inbox: ["i3"] },
      }
    );
    const result = await fixture.run(["context", "--json"]);
    expect(fixture.calls().map((call) => call.input.payload)).toEqual([
      {},
      { cursor: "r2", inboxCursor: "i2" },
      { inboxCursor: "i3" },
    ]);
    expect(parseJsonOutput(result.stdout)).toEqual({
      ok: true,
      operation: SessionMeshCommandOperation.Context,
      result: {
        currentAgentId: "me",
        roster: ["r1", "r2"],
        inbox: ["i1", "i2", "i3"],
      },
      complete: true,
    });
  });

  it("reads one page with --page and --cursor", async () => {
    fixture.respond({
      ok: true,
      commandResult: { agents: [1], nextCursor: "c3" },
    });
    const result = await fixture.run([
      "list",
      "--page",
      "--cursor",
      "c2",
      "--json",
    ]);
    expect(fixture.calls().map((call) => call.input.payload)).toEqual([
      { cursor: "c2" },
    ]);
    expect(parseJsonOutput(result.stdout)).toMatchObject({
      complete: false,
      nextCursor: "c3",
    });
  });
});

describe("AC-005 output", () => {
  it("prints exactly one JSON document with --json", async () => {
    fixture.respond({ ok: true, commandResult: { enabled: true } });
    const result = await fixture.run(["wake", "--json"]);
    expect(parseJsonOutput(result.stdout)).toEqual({
      ok: true,
      operation: SessionMeshCommandOperation.Wake,
      result: { enabled: true },
    });
    expect(result.stderr).toBe("");
  });

  it("prints the result's own field names without --json", async () => {
    fixture.respond({
      ok: true,
      commandResult: {
        messageId: "m-1",
        recipients: [{ agentId: "a", outcome: "queued" }],
      },
    });
    const result = await fixture.run(["status", "m-1"]);
    expect(result.stdout).toBe(
      "messageId: m-1\nrecipients:\n  agentId: a\n  outcome: queued\n"
    );
  });

  it("prints the version", async () => {
    expect((await fixture.run(["--version"])).stdout).toBe("9.9.9\n");
  });
});

describe("AC-006 nothing is sent when Desktop cannot take it", () => {
  it("names a missing Desktop", async () => {
    const result = await fixture.run(["inbox"], {
      toolDirectory: fixture.home,
    });
    expect(result.exitCode).toBe(MeshExitCode.DesktopUnavailable);
    expect(result.stderr).toBe(
      "ClosedLoop Desktop was not found on this machine. Install and open it, then sign in.\n"
    );
    expect(fixture.calls()).toEqual([]);
  });

  it("names a Desktop older than the tool", async () => {
    fixture.writeCapabilities("not json");
    const result = await fixture.run(["inbox"]);
    expect(result.exitCode).toBe(MeshExitCode.DesktopUnavailable);
    expect(result.stderr).toBe(
      "This ClosedLoop Desktop is older than this tool needs. Update Desktop and open it once.\n"
    );
    expect(fixture.calls()).toEqual([]);
  });

  it("names the command an older Desktop does not support", async () => {
    fixture.writeCapabilities({
      schemaVersion: 1,
      operations: ["list"],
      principals: [SessionMeshCommandPrincipal.Person],
    });
    const result = await fixture.run(["claims"]);
    expect(result.stderr).toBe(
      "This ClosedLoop Desktop does not support claims. Update Desktop.\n"
    );
    expect(fixture.calls()).toEqual([]);
  });

  it.each([
    ["no marker", null],
    ["a dead pid", "2147483646\nhash\n"],
    ["pid 1", "1\nhash\n"],
  ])("names a Desktop that is not running (%s)", async (_label, marker) => {
    fixture.writeMarker(marker);
    const result = await fixture.run(["inbox"]);
    expect(result.exitCode).toBe(MeshExitCode.DesktopUnavailable);
    expect(result.stderr).toBe(
      "ClosedLoop Desktop is not running or is signed out. Open it and sign in.\n"
    );
    expect(fixture.calls()).toEqual([]);
  });

  it("ignores capability fields it does not know", async () => {
    fixture.writeCapabilities({
      schemaVersion: 2,
      operations: ["fetch"],
      principals: [],
      future: true,
    });
    expect((await fixture.run(["inbox"])).exitCode).toBe(MeshExitCode.Ok);
  });
});

describe("AC-009 AC-013 a person at a terminal", () => {
  it("speaks as the person when the shell has no agent session", async () => {
    await fixture.run(["inbox"], { env: {} });
    expect(fixture.calls()[0]?.input).toEqual({
      principal: SessionMeshCommandPrincipal.Person,
      operation: SessionMeshCommandOperation.Fetch,
      payload: {},
    });
  });

  it("never claims the person for an agent shell or a named Mesh ID", async () => {
    await fixture.run(["inbox"]);
    await fixture.run(["inbox", "--agent-id", "claude:x"], { env: {} });
    expect(fixture.calls().map((call) => call.input.principal)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it("requires --to on a person's send and sends nothing without it", async () => {
    const result = await fixture.run(
      ["send", "--kind", "request", "--summary", "x", "--json"],
      { env: {} }
    );
    expect(result.exitCode).toBe(MeshExitCode.Usage);
    expect(parseJsonOutput(result.stdout).error).toEqual({
      code: MeshToolErrorCode.RecipientRequired,
      message: SESSION_MESH_TOOL_GAP_MESSAGES.recipientRequired,
    });
    expect(fixture.calls()).toEqual([]);
  });

  it("refuses person mode against a Desktop that lists no terminal sender", async () => {
    fixture.writeCapabilities({ schemaVersion: 1, operations: ["fetch"] });
    const result = await fixture.run(["inbox"], { env: {} });
    expect(result.exitCode).toBe(MeshExitCode.DesktopUnavailable);
    expect(fixture.calls()).toEqual([]);
  });
});

describe("usage errors are refused before anything is sent", () => {
  it.each([
    [["teleport"]],
    [["send", "--kind", "discovery", "--summary", "x", "--recipients", "a"]],
    [["send", "--kind", "gossip", "--summary", "x", "--to", "a"]],
    [["send", "--kind", "discovery", "--to", "a"]],
    [
      [
        "send",
        "--kind",
        "discovery",
        "--summary",
        "x",
        "--to",
        "a",
        "--expires-in",
        "0",
      ],
    ],
    [["reply", "m-1", "--summary", "x"]],
    [["ack"]],
    [["wake", "maybe"]],
    [["withdraw"]],
    [["list", "--max-pages", "0"]],
    [
      [
        "feedback",
        "m-1",
        "--kind",
        "useful",
        "--rationale",
        "r",
        "--cost-saved-usd",
        "-1",
      ],
    ],
  ])("%j exits 2", async (argv) => {
    const result = await fixture.run(argv);
    expect(result.exitCode).toBe(MeshExitCode.Usage);
    expect(fixture.calls()).toEqual([]);
  });
});

describe("AC-007 global options before the command name, as the managed skill writes them", () => {
  it("reads --harness and --json ahead of the command", async () => {
    const result = await fixture.run(
      ["--harness", "codex", "claims", "--json"],
      {
        env: { CODEX_THREAD_ID: "t-1" },
      }
    );
    expect(result.exitCode).toBe(MeshExitCode.Ok);
    expect(fixture.calls()[0]?.argv).toEqual(["MeshCommand", "codex"]);
    expect(parseJsonOutput(result.stdout).operation).toBe(
      SessionMeshCommandOperation.Claims
    );
  });

  it("reads --flag=value and every global ahead of the command", async () => {
    await fixture.run([
      "--harness=claude",
      "--json",
      "--agent-id",
      "claude:sub",
      "--max-pages",
      "1",
      "inbox",
    ]);
    expect(fixture.calls()[0]?.input).toMatchObject({
      agentId: "claude:sub",
      operation: SessionMeshCommandOperation.Fetch,
    });
  });

  it("refuses a command's own flag, or a global missing its value, ahead of the command", async () => {
    for (const argv of [["--kind", "claim", "send"], ["--harness"]]) {
      const result = await fixture.run(argv);
      expect(result.exitCode).toBe(MeshExitCode.Usage);
    }
    expect(fixture.calls()).toEqual([]);
  });
});

describe("AC-004 a capped context names the flag for each list it did not finish", () => {
  const page = (next: Record<string, string>) => ({
    ok: true,
    commandResult: { roster: [], inbox: [], ...next },
  });

  it("names --inbox-cursor when only the inbox remains", async () => {
    fixture.respond(page({ nextInboxCursor: "i2" }));
    const result = await fixture.run(["context", "--max-pages", "1"]);
    expect(result.stderr).toBe(
      "Stopped after 1 pages. Continue with --inbox-cursor 'i2'.\n"
    );
  });

  it("names both when both remain, and carries both in JSON", async () => {
    fixture.respond(page({ nextRosterCursor: "r2", nextInboxCursor: "i2" }));
    const human = await fixture.run(["context", "--max-pages", "1"]);
    expect(human.stderr).toBe(
      "Stopped after 1 pages. Continue with --cursor 'r2' --inbox-cursor 'i2'.\n"
    );
    const json = await fixture.run(["context", "--max-pages", "1", "--json"]);
    expect(parseJsonOutput(json.stdout)).toMatchObject({
      complete: false,
      nextCursor: "r2",
      nextInboxCursor: "i2",
    });
  });

  it("continues from both flags", async () => {
    fixture.respond(page({}));
    await fixture.run(["context", "--cursor", "r2", "--inbox-cursor", "i2"]);
    expect(fixture.calls()[0]?.input.payload).toEqual({
      cursor: "r2",
      inboxCursor: "i2",
    });
  });
});

describe("a malformed page fails closed instead of reading as empty", () => {
  it.each([
    ["a list page without its items", ["list"], { nextCursor: "c2" }],
    [
      "an inbox page whose items are not a list",
      ["inbox"],
      { messages: "none" },
    ],
    ["a context page without its roster", ["context"], { inbox: [] }],
  ])("%s", async (_label, argv, commandResult) => {
    fixture.respond({ ok: true, commandResult });
    const result = await fixture.run([...argv, "--json"]);
    expect(result.exitCode).toBe(MeshExitCode.Refused);
    expect(parseJsonOutput(result.stdout)).toMatchObject({
      ok: false,
      complete: false,
      error: { code: MeshToolErrorCode.MalformedPage },
    });
  });
});

describe('the approved gap messages (Daveth Oakhurst, 2026-11-15: "Approve all five")', () => {
  it("read exactly as approved", () => {
    expect(SESSION_MESH_TOOL_GAP_MESSAGES.unknownCommand("teleport")).toBe(
      "closedloop-mesh has no command teleport. Run closedloop-mesh --help to see the commands."
    );
    expect(
      SESSION_MESH_TOOL_GAP_MESSAGES.invalidArguments("send", "--recipients")
    ).toBe(
      "The arguments for send are not valid (--recipients). Run closedloop-mesh --help to see its flags."
    );
    expect(SESSION_MESH_TOOL_GAP_MESSAGES.invalidArguments("ack")).toBe(
      "The arguments for ack are not valid. Run closedloop-mesh --help to see its flags."
    );
    expect(SESSION_MESH_TOOL_GAP_MESSAGES.recipientRequired).toBe(
      "A message sent from a terminal needs at least one --to with a Mesh ID from list."
    );
    expect(SESSION_MESH_TOOL_GAP_MESSAGES.personUnsupported).toBe(
      "This ClosedLoop Desktop does not accept commands from a terminal. Update Desktop."
    );
    expect(SESSION_MESH_TOOL_GAP_MESSAGES.handlerUnavailable).toBe(
      "ClosedLoop Desktop's Mesh handler could not be started. Update Desktop and open it once."
    );
  });
});

describe("the gap messages and the help, as printed", () => {
  it("prints the help with --help and exits 0", async () => {
    const result = await fixture.run(["--help"]);
    expect(result.exitCode).toBe(MeshExitCode.Ok);
    expect(result.stdout).toBe(SESSION_MESH_TOOL_HELP);
    expect(fixture.calls()).toEqual([]);
  });

  it("prints the help on stderr and exits 2 with no command", async () => {
    const result = await fixture.run([]);
    expect(result.exitCode).toBe(MeshExitCode.Usage);
    expect(result.stderr).toBe(SESSION_MESH_TOOL_HELP);
  });

  it("names an unknown command", async () => {
    const result = await fixture.run(["teleport"]);
    expect(result.stderr).toBe(
      `${SESSION_MESH_TOOL_GAP_MESSAGES.unknownCommand("teleport")}\n`
    );
  });

  it("names the flag Node's parser refused", async () => {
    const result = await fixture.run(["send", "--recipients", "a"]);
    expect(result.stderr).toBe(
      `${SESSION_MESH_TOOL_GAP_MESSAGES.invalidArguments("send", "--recipients")}\n`
    );
  });

  it("names a person's send without --to and a Desktop without terminal support", async () => {
    const send = await fixture.run(
      ["send", "--kind", "request", "--summary", "x"],
      { env: {} }
    );
    expect(send.stderr).toBe(
      `${SESSION_MESH_TOOL_GAP_MESSAGES.recipientRequired}\n`
    );
    fixture.writeCapabilities({ schemaVersion: 1, operations: ["fetch"] });
    const inbox = await fixture.run(["inbox"], { env: {} });
    expect(inbox.stderr).toBe(
      `${SESSION_MESH_TOOL_GAP_MESSAGES.personUnsupported}\n`
    );
  });
});

describe("the tool's file name has one spelling", () => {
  it("names the bin Desktop stages SESSION_MESH_TOOL_FILENAME", () => {
    const manifest = z
      .object({ bin: z.object({ "closedloop-mesh": z.string() }) })
      .parse(
        JSON.parse(
          readFileSync(
            path.resolve(import.meta.dirname, "../../package.json"),
            "utf8"
          )
        )
      );
    expect(path.basename(manifest.bin["closedloop-mesh"])).toBe(
      SESSION_MESH_TOOL_FILENAME
    );
  });
});

describe("AC-010 an agent call never becomes the person", () => {
  it("sends no principal when --harness is given and the shell has no session variable", async () => {
    fixture.respond({
      ok: false,
      error:
        "Mesh commands require this harness's locally registered session in the current account",
    });
    const result = await fixture.run(["--harness", "claude", "inbox"], {
      env: {},
    });
    expect(fixture.calls()[0]?.input).toEqual({
      operation: SessionMeshCommandOperation.Fetch,
      payload: {},
    });
    expect(result.exitCode).toBe(MeshExitCode.Refused);
    expect(result.stderr).toBe(
      "Mesh commands require this harness's locally registered session in the current account\n"
    );
  });

  it("still speaks as the person with no --harness and no session variable", async () => {
    await fixture.run(["inbox"], { env: {} });
    expect(fixture.calls()[0]?.input.principal).toBe(
      SessionMeshCommandPrincipal.Person
    );
  });
});

describe("AC-005 message text cannot drive the terminal", () => {
  it("writes control and bidi characters as visible escapes in human output", async () => {
    fixture.respond({
      ok: true,
      commandResult: {
        summary: "clear\u001b[2Jdone‮evil\nnext",
        "key\u0007": "v",
      },
    });
    const result = await fixture.run(["read", "m-1"]);
    expect(result.stdout).toBe(
      "summary: clear\\u001b[2Jdone\\u202eevil\\nnext\nkey\\u0007: v\n"
    );
  });

  it("leaves JSON output to JSON's own escaping", async () => {
    fixture.respond({ ok: true, commandResult: { summary: "a\u001bb" } });
    const result = await fixture.run(["read", "m-1", "--json"]);
    expect(parseJsonOutput(result.stdout).result).toEqual({
      summary: "a\u001bb",
    });
  });
});

describe("AC-006 a read that found no listener or no token changed nothing", () => {
  it("exits 3 without a retry when a read's listener was unavailable", async () => {
    fixture.respond({
      ok: false,
      error: SESSION_MESH_HANDLER_LISTENER_UNAVAILABLE_ERROR,
    });
    const result = await fixture.run(["inbox", "--json"]);
    expect(result.exitCode).toBe(MeshExitCode.DesktopUnavailable);
    expect(fixture.calls()).toHaveLength(1);
    expect(parseJsonOutput(result.stdout).error).toEqual({
      code: MeshToolErrorCode.RuntimeNotLive,
      message:
        "ClosedLoop Desktop is not running or is signed out. Open it and sign in.",
    });
  });

  it("exits 3 when the handler had no token", async () => {
    fixture.respond({ ok: false, error: SESSION_MESH_HANDLER_NO_TOKEN_ERROR });
    const result = await fixture.run(["inbox", "--json"]);
    expect(result.exitCode).toBe(MeshExitCode.DesktopUnavailable);
    expect(parseJsonOutput(result.stdout).error).toEqual({
      code: MeshToolErrorCode.HandlerUnavailable,
      message: SESSION_MESH_TOOL_GAP_MESSAGES.handlerUnavailable,
    });
  });
});

describe("AC-004 context --page reports both cursors", () => {
  it("is incomplete while either list continues, with both cursors", async () => {
    fixture.respond({
      ok: true,
      commandResult: {
        roster: [],
        inbox: [],
        nextRosterCursor: "r2",
        nextInboxCursor: "i2",
      },
    });
    const result = await fixture.run(["context", "--page", "--json"]);
    expect(parseJsonOutput(result.stdout)).toMatchObject({
      complete: false,
      nextCursor: "r2",
      nextInboxCursor: "i2",
    });
  });

  it("is complete only when neither list continues", async () => {
    fixture.respond({
      ok: true,
      commandResult: { roster: [], inbox: [], nextInboxCursor: "i2" },
    });
    const partial = await fixture.run(["context", "--page", "--json"]);
    expect(parseJsonOutput(partial.stdout)).toMatchObject({
      complete: false,
      nextInboxCursor: "i2",
    });
    fixture.respond({ ok: true, commandResult: { roster: [], inbox: [] } });
    const done = await fixture.run(["context", "--page", "--json"]);
    expect(parseJsonOutput(done.stdout)).toMatchObject({ complete: true });
  });
});

describe("AC-004 --max-pages is bounded", () => {
  it("reads at most 100 pages however many are asked for", async () => {
    fixture.respond({
      ok: true,
      commandResult: { agents: [], nextCursor: "again" },
    });
    const result = await fixture.run([
      "list",
      "--max-pages",
      "100000",
      "--json",
    ]);
    expect(fixture.calls()).toHaveLength(100);
    expect(parseJsonOutput(result.stdout)).toMatchObject({
      complete: false,
      nextCursor: "again",
    });
  }, 60_000);
});
