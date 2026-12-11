import {
  SESSION_MESH_HANDLER_LISTENER_UNAVAILABLE_ERROR,
  SESSION_MESH_HANDLER_RESPONSE_LOST_ERRORS,
  SessionMeshCommandOperation,
} from "@repo/api/src/types/session-mesh-local";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MeshExitCode, MeshToolErrorCode } from "../exit-codes.js";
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

describe("AC-003 a publish that may have been stored is retried with its key", () => {
  const sendArgs = [
    "send",
    "--kind",
    "request",
    "--summary",
    "x",
    "--to",
    "a",
    "--json",
  ];
  it.each([
    SESSION_MESH_HANDLER_LISTENER_UNAVAILABLE_ERROR,
    ...SESSION_MESH_HANDLER_RESPONSE_LOST_ERRORS,
  ])(
    "%s: retried with the same key, then exit 75 with the key",
    async (error) => {
      fixture.respond({ ok: false, error });
      const result = await fixture.run(sendArgs);
      expect(result.exitCode).toBe(MeshExitCode.OutcomeUnknown);
      expect(
        fixture.calls().map((call) => call.input.payload.idempotencyKey)
      ).toEqual(["key-1", "key-1", "key-1"]);
      expect(parseJsonOutput(result.stdout)).toMatchObject({
        idempotencyKey: "key-1",
        error: { code: MeshToolErrorCode.OutcomeUnknown },
      });
    }
  );

  it.each([...SESSION_MESH_HANDLER_RESPONSE_LOST_ERRORS])(
    "%s on a read: not retried, Desktop's failure passed through",
    async (error) => {
      fixture.respond({ ok: false, error });
      const result = await fixture.run(["claims"]);
      expect(result.exitCode).toBe(MeshExitCode.Refused);
      expect(fixture.calls()).toHaveLength(1);
      expect(result.stderr).toBe(`${error}\n`);
    }
  );
});

describe("AC-005 nothing from a message reaches the terminal raw", () => {
  it("escapes C1, DEL and every bidi control, including in nested arrays and keys", async () => {
    fixture.respond({
      ok: true,
      commandResult: {
        summary: "a\u009b2Jb\u007fc\u2066d",
        context: [[{ "\u202ekey": "\u009d8;;x\u0007" }]],
      },
    });
    const result = await fixture.run(["read", "m-1"]);
    expect(result.stdout).toBe(
      'summary: a\\u009b2Jb\\u007fc\\u2066d\ncontext: {"\\u202ekey":"\\u009d8;;x\\u0007"}\n'
    );
  });

  it("escapes a cursor in the --page trailer and quotes it in the capped notice", async () => {
    fixture.respond({
      ok: true,
      commandResult: { agents: [], nextCursor: "c\u001b]52;c;eA==\u0007" },
    });
    const page = await fixture.run(["list", "--page"]);
    expect(page.stdout).toBe(
      "agents: \nnextCursor: c\\u001b]52;c;eA==\\u0007\ncomplete: false\nnextCursor: c\\u001b]52;c;eA==\\u0007\n"
    );
    const capped = await fixture.run(["list", "--max-pages", "1"]);
    expect(capped.stderr).toBe(
      "Stopped after 1 pages. Continue with --cursor 'c\\u001b]52;c;eA==\\u0007'.\n"
    );
  });

  it("escapes Desktop's error sentence", async () => {
    fixture.respond({ ok: false, error: "nope\u001b[2J" });
    const result = await fixture.run(["claims"]);
    expect(result.stderr).toBe("nope\\u001b[2J\n");
  });
});

describe("AC-001 a global option with an inline value reads only that value", () => {
  it("--harness=codex then the command", async () => {
    await fixture.run(["--harness=codex", "inbox"], {
      env: { CODEX_THREAD_ID: "t-1" },
    });
    const [call] = fixture.calls();
    expect(call?.argv).toEqual(["MeshCommand", "codex"]);
    expect(call?.input.operation).toBe(SessionMeshCommandOperation.Fetch);
  });
});

describe("AC-005 JSON output keeps terminal controls escaped", () => {
  it("writes DEL, C1 and bidi controls as escapes and parses back to the same values", async () => {
    const summary = "a\u007fb\u009bc\u202ed\u2066e";
    fixture.respond({ ok: true, commandResult: { summary } });
    const result = await fixture.run(["read", "m-1", "--json"]);
    expect(parseJsonOutput(result.stdout).result).toEqual({ summary });
    for (const character of ["\u007f", "\u009b", "\u202e", "\u2066"]) {
      expect(result.stdout.includes(character)).toBe(false);
    }
    expect(result.stdout).toContain("a\\u007fb\\u009bc\\u202ed\\u2066e");
  });
});

describe('AC-009 AC-013 the approved --help text (Daveth Oakhurst, in chat, 2026-11-16: "approve"; `grok` added to --harness by Marisol Ashgrove\'s ISS-13911 ruling, 2026-11-20; `avoidance-stop` and `avoidance-complete` approved by Marisol Ashgrove, 2026-12-07, ISS-15217)', () => {
  it("prints the approved text verbatim", async () => {
    const result = await fixture.run(["--help"]);
    expect(result.stdout).toBe(
      "Usage: closedloop-mesh [--json] [--harness claude|codex|grok] [--agent-id <meshId>] <command> [options]\n\nCommands:\n  list [--repository name]\n  inbox\n  read <messageId>\n  send --kind <kind> --summary <text> [--to <meshId>]... [--expires-in <seconds>]\n  reply <messageId> --to <meshId> --summary <text>\n  status <messageId> | status --key <idempotencyKey>\n  claims\n  withdraw <messageId>...\n  ack <messageId> | hold, refuse or dismiss <messageId> [--reason <text>]\n  mute [--off] [--digest-only]\n  subscribe | unsubscribe [--digest-only]\n  wake [on|off]\n  context [--inbox-cursor <cursor>]\n  feedback <messageId> --kind useful|not_useful|cant_tell|conflict_resolved --rationale <text> [--time-saved-minutes <n>] [--cost-saved-usd <n>]\n  avoidance-stop <messageId> --work-scope <scope> --completing-agent <meshId> --evidence <text>\n  avoidance-complete <incidentId> --outcome <messageId> --evidence <text> [--session-id <cloudSessionId>] [--conflicts-prevented <n>]\n\nOptions:\n  --json                    print one JSON document\n  --idempotency-key <key>   resume a send, reply or feedback whose outcome was unknown\n  --cursor <cursor>         continue a list from a cursor\n  --page                    read one page only\n  --max-pages <n>           stop a list after n pages (default 20)\n  --handler <path>          use this Mesh handler\n  --version                 print the version\n\nClosedLoop Desktop must be running and signed in. Without an agent session in the shell, commands run as you, and send needs --to.\n"
    );
  });
});

describe("AC-003 a publish whose handler started but gave no whole answer is unknown (PR #9940 review)", () => {
  const sendArgs = [
    "send",
    "--kind",
    "request",
    "--summary",
    "x",
    "--to",
    "a",
    "--json",
  ];
  const keys = () =>
    fixture.calls().map((call) => call.input.payload.idempotencyKey);

  it("truncated stdout: retried with the same key, then exit 75 with the key", async () => {
    fixture.respond({ ok: true, rawStdout: '{"ok":true,"commandResult":' });
    const result = await fixture.run(sendArgs);
    expect(result.exitCode).toBe(MeshExitCode.OutcomeUnknown);
    expect(keys()).toEqual(["key-1", "key-1", "key-1"]);
    expect(parseJsonOutput(result.stdout)).toMatchObject({
      ok: false,
      idempotencyKey: "key-1",
      error: { code: MeshToolErrorCode.OutcomeUnknown },
    });
  });

  it("stdout past the 2 MiB limit: exit 75 with the key", async () => {
    fixture.respond({ ok: true, rawStdout: "x".repeat(2 * 1024 * 1024 + 1) });
    const result = await fixture.run(sendArgs);
    expect(result.exitCode).toBe(MeshExitCode.OutcomeUnknown);
    expect(parseJsonOutput(result.stdout)).toMatchObject({
      idempotencyKey: "key-1",
      error: { code: MeshToolErrorCode.OutcomeUnknown },
    });
  });

  it("a handler that never starts sent nothing: exit 3, not retried", async () => {
    const result = await fixture.run(sendArgs, {
      execPath: `${fixture.directory}/no-such-runtime`,
    });
    expect(result.exitCode).toBe(MeshExitCode.DesktopUnavailable);
    expect(fixture.calls()).toEqual([]);
    expect(parseJsonOutput(result.stdout)).toMatchObject({
      error: { code: MeshToolErrorCode.HandlerUnavailable },
    });
  });

  it("truncated stdout on a read is still Desktop unavailable, run once", async () => {
    fixture.respond({ ok: true, rawStdout: '{"ok":true,"commandResult":' });
    const result = await fixture.run(["claims", "--json"]);
    expect(result.exitCode).toBe(MeshExitCode.DesktopUnavailable);
    expect(fixture.calls()).toHaveLength(1);
    expect(parseJsonOutput(result.stdout)).toMatchObject({
      error: { code: MeshToolErrorCode.HandlerUnavailable },
    });
  });
});

describe("AC-003 a publication the cloud refused is a failed outcome (PR #9940 review)", () => {
  it("accepted: false inside a successful command result exits 1, once, with the key", async () => {
    const commandResult = {
      queued: false,
      accepted: false,
      idempotencyKey: "key-1",
      refusal: { status: 409 },
    };
    fixture.respond({ ok: true, commandResult });
    const result = await fixture.run([
      "send",
      "--kind",
      "request",
      "--summary",
      "x",
      "--to",
      "a",
      "--json",
    ]);
    expect(result.exitCode).toBe(MeshExitCode.Refused);
    expect(fixture.calls()).toHaveLength(1);
    expect(parseJsonOutput(result.stdout)).toEqual({
      ok: false,
      operation: SessionMeshCommandOperation.Publish,
      result: commandResult,
      idempotencyKey: "key-1",
      error: { code: MeshToolErrorCode.DesktopRefused },
    });
  });

  it("an accepted publication still exits 0", async () => {
    fixture.respond({
      ok: true,
      commandResult: { queued: false, accepted: true, idempotencyKey: "key-1" },
    });
    const result = await fixture.run([
      "reply",
      "m-1",
      "--to",
      "a",
      "--summary",
      "x",
    ]);
    expect(result.exitCode).toBe(MeshExitCode.Ok);
  });
});

describe("AC-004 a resumed context walk reads only the list its cursor names (PR #9940 review)", () => {
  it("--cursor alone continues the roster and does not re-read the inbox", async () => {
    fixture.respond({
      ok: true,
      commandResult: {
        roster: [{ agentId: "claude:r2" }],
        inbox: [{ id: "i1" }],
        nextInboxCursor: "i2",
      },
    });
    const result = await fixture.run(["context", "--cursor", "r2", "--json"]);
    expect(result.exitCode).toBe(MeshExitCode.Ok);
    expect(fixture.calls()).toHaveLength(1);
    const output = parseJsonOutput(result.stdout);
    expect(output).toMatchObject({
      complete: true,
      result: { roster: [{ agentId: "claude:r2" }], inbox: [] },
    });
    expect(output).not.toHaveProperty("nextInboxCursor");
  });

  it("a fresh walk still follows both lists from the first page", async () => {
    fixture.respond(
      {
        ok: true,
        commandResult: {
          roster: [],
          inbox: [{ id: "i1" }],
          nextInboxCursor: "i2",
        },
      },
      { ok: true, commandResult: { roster: [], inbox: [{ id: "i2" }] } }
    );
    const result = await fixture.run(["context", "--json"]);
    expect(fixture.calls()).toHaveLength(2);
    expect(parseJsonOutput(result.stdout)).toMatchObject({
      complete: true,
      result: { inbox: [{ id: "i1" }, { id: "i2" }] },
    });
  });
});
