import { describe, expect, it } from "vitest";
import { parseCodexRollout } from "./parse-codex";

function sessionMeta(
  fields: Record<string, unknown>,
  ts = "2026-08-01T10:00:00.000Z"
): string {
  return JSON.stringify({
    type: "session_meta",
    timestamp: ts,
    payload: fields,
  });
}

function turnCtx(model: string, ts = "2026-08-01T10:00:01.000Z"): string {
  return JSON.stringify({
    type: "turn_context",
    timestamp: ts,
    payload: { model },
  });
}

function tokenCount(ts = "2026-08-01T10:00:10.000Z"): string {
  return JSON.stringify({
    type: "event_msg",
    timestamp: ts,
    payload: {
      type: "token_count",
      info: {
        total_token_usage: {
          input_tokens: 10,
          cached_input_tokens: 0,
          output_tokens: 5,
        },
      },
    },
  });
}

describe("parseCodexRollout — returns null when no timestamp anywhere (Branch 260[0])", () => {
  it("returns null when all records lack timestamps", async () => {
    const lines = [
      JSON.stringify({ type: "session_meta", payload: { cwd: "/work" } }),
      JSON.stringify({ type: "turn_context", payload: { model: "gpt-5" } }),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "no-ts" });
    expect(session).toBeNull();
  });
});

describe("applySessionMeta — workdir field as cwd fallback (Branch 198[0])", () => {
  it("uses workdir as cwd when cwd is absent", async () => {
    const lines = [
      sessionMeta({ workdir: "/home/me/project" }),
      turnCtx("gpt-5"),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "workdir" });
    expect(session).not.toBeNull();
    expect(session?.cwd).toBe("/home/me/project");
  });

  it("prefers cwd over workdir when both are present", async () => {
    const lines = [
      sessionMeta({ cwd: "/preferred", workdir: "/fallback" }),
      turnCtx("gpt-5"),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "cwd-over-workdir",
    });
    expect(session?.cwd).toBe("/preferred");
  });
});

describe("applySessionMeta — originator as session entrypoint (Branch 205[1])", () => {
  it("uses originator as the session entrypoint", async () => {
    const lines = [
      sessionMeta({ cwd: "/work", originator: "codex-tui" }),
      turnCtx("gpt-5"),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "originator" });
    expect(session).not.toBeNull();
    expect(session?.entrypoint).toBe("codex-tui");
  });

  it("defaults entrypoint to 'codex' when originator is absent", async () => {
    const lines = [
      sessionMeta({ cwd: "/work" }),
      turnCtx("gpt-5"),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "no-originator",
    });
    expect(session?.entrypoint).toBe("codex");
  });

  it("originator is only captured once (first non-null wins)", async () => {
    const lines = [
      sessionMeta({ cwd: "/work", originator: "codex-tui" }),
      sessionMeta(
        { cwd: "/work2", originator: "codex_exec" },
        "2026-08-01T10:00:01.000Z"
      ),
      turnCtx("gpt-5"),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "originator-first-wins",
    });
    expect(session?.entrypoint).toBe("codex-tui");
  });
});

describe("applySessionMeta — git branch extraction", () => {
  it("reads branch from git.branch object field (Branch 207[0], 209[0])", async () => {
    const lines = [
      sessionMeta({ cwd: "/work", git: { branch: "feat/my-branch" } }),
      turnCtx("gpt-5"),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "git-branch" });
    expect(session?.gitBranch).toBe("feat/my-branch");
  });

  it("falls back to git.ref when branch is absent from git object (Branch 208[0])", async () => {
    const lines = [
      sessionMeta({ cwd: "/work", git: { ref: "refs/heads/main" } }),
      turnCtx("gpt-5"),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "git-ref" });
    expect(session?.gitBranch).toBe("refs/heads/main");
  });

  it("reads git_branch as a top-level string field when git object is absent (Branch 210[0])", async () => {
    const lines = [
      sessionMeta({ cwd: "/work", git_branch: "release/1.0" }),
      turnCtx("gpt-5"),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "git-branch-str",
    });
    expect(session?.gitBranch).toBe("release/1.0");
  });

  it("gitBranch is null when neither git nor git_branch is present", async () => {
    const lines = [
      sessionMeta({ cwd: "/work" }),
      turnCtx("gpt-5"),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "no-git" });
    expect(session?.gitBranch).toBeNull();
  });

  it("gitBranch is captured only from the first session_meta that has it (first wins)", async () => {
    const lines = [
      sessionMeta({ cwd: "/work", git: { branch: "first-branch" } }),
      sessionMeta(
        { cwd: "/work2", git: { branch: "second-branch" } },
        "2026-08-01T10:00:01.000Z"
      ),
      turnCtx("gpt-5"),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "git-first-wins",
    });
    expect(session?.gitBranch).toBe("first-branch");
  });
});

describe("applySessionMeta — codex-auto-review model exclusion (Branches 212-213)", () => {
  it("does not set session model when session_meta.model is codex-auto-review (Branch 212[0])", async () => {
    const lines = [
      sessionMeta({ cwd: "/work", model: "codex-auto-review" }),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "session-meta-auto-review",
    });
    expect(session).not.toBeNull();
    expect(session?.model).not.toBe("codex-auto-review");
  });

  it("uses model from session_meta when it is a real model (control, Branch 212[1])", async () => {
    const lines = [
      sessionMeta({ cwd: "/work", model: "gpt-4o" }),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "session-meta-model",
    });
    expect(session?.model).toBe("gpt-4o");
  });
});

describe("applySessionMeta — version field extraction", () => {
  it("reads version from cli_version field", async () => {
    const lines = [
      sessionMeta({ cwd: "/work", cli_version: "2.1.0" }),
      turnCtx("gpt-5"),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "cli-version",
    });
    expect(session?.version).toBe("2.1.0");
  });

  it("falls back to version field when cli_version is absent", async () => {
    const lines = [
      sessionMeta({ cwd: "/work", version: "1.0.0" }),
      turnCtx("gpt-5"),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "version-field",
    });
    expect(session?.version).toBe("1.0.0");
  });
});

describe("applySessionMeta — forked_from_id lineage pointer (FEA-3708) (Branches 196-197)", () => {
  it("captures forked_from_id when no parent_thread_id is present (Branch 196[0])", async () => {
    const lines = [
      sessionMeta({ cwd: "/work", forked_from_id: "parent-rollout-uuid" }),
      turnCtx("gpt-5"),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "forked" });
    expect(session).not.toBeNull();
    expect(session?.codexForkedFromId).toBe("parent-rollout-uuid");
  });

  it("skips forked_from_id when parent_thread_id is present (subagent spawn, not fork) (Branch 196[1])", async () => {
    const lines = [
      sessionMeta({
        cwd: "/work",
        forked_from_id: "parent-thread-id",
        parent_thread_id: "parent-thread-id",
      }),
      turnCtx("gpt-5"),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "subagent-spawn",
    });
    expect(session?.codexForkedFromId).toBeUndefined();
  });

  it("skips forked_from_id when source.subagent.thread_spawn.parent_thread_id is set", async () => {
    const lines = [
      sessionMeta({
        cwd: "/work",
        forked_from_id: "parent-thread-uuid",
        source: {
          subagent: {
            thread_spawn: { parent_thread_id: "parent-thread-uuid" },
          },
        },
      }),
      turnCtx("gpt-5"),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "subagent-spawn-nested",
    });
    expect(session?.codexForkedFromId).toBeUndefined();
  });

  it("does not overwrite forked_from_id once set (first wins) (Branch 197[1])", async () => {
    const lines = [
      sessionMeta({ cwd: "/work", forked_from_id: "first-parent" }),
      sessionMeta(
        { cwd: "/work2", forked_from_id: "second-parent" },
        "2026-08-01T10:00:01.000Z"
      ),
      turnCtx("gpt-5"),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "forked-first-wins",
    });
    expect(session?.codexForkedFromId).toBe("first-parent");
  });
});

describe("applyTurnContext — codex-auto-review exclusion (Branch 214[1], 216[1])", () => {
  it("does not set acc.model but still sets currentTurnModel for codex-auto-review (Branch 214[1])", async () => {
    const lines = [
      sessionMeta({ cwd: "/work" }),
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-08-01T10:00:01.000Z",
        payload: { model: "codex-auto-review" },
      }),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "auto-review-tc",
    });
    expect(session).not.toBeNull();
    expect(session?.model).not.toBe("codex-auto-review");
    expect(session?.tokensByModel["codex-auto-review"]).toBeUndefined();
  });

  it("does not set acc.model when turn_context has no model field (Branch 216[1] false)", async () => {
    const lines = [
      sessionMeta({ cwd: "/work" }),
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-08-01T10:00:01.000Z",
        payload: {},
      }),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "tc-no-model",
    });
    expect(session).not.toBeNull();
    expect(session?.model).toBeNull();
  });
});

describe("applyTurnContext — cwd from turn_context (Branches 217-218)", () => {
  it("sets cwd from turn_context when session_meta did not provide it (Branch 217[0])", async () => {
    const lines = [
      sessionMeta({ cli_version: "1.0" }),
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-08-01T10:00:01.000Z",
        payload: { model: "gpt-5", cwd: "/from-turn-context" },
      }),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "tc-cwd" });
    expect(session).not.toBeNull();
    expect(session?.cwd).toBe("/from-turn-context");
  });

  it("does not overwrite cwd from session_meta (Branch 217[0] false — cwd already set)", async () => {
    const lines = [
      sessionMeta({ cwd: "/from-session-meta" }),
      JSON.stringify({
        type: "turn_context",
        timestamp: "2026-08-01T10:00:01.000Z",
        payload: { model: "gpt-5", cwd: "/from-turn-context" },
      }),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "tc-cwd-no-overwrite",
    });
    expect(session?.cwd).toBe("/from-session-meta");
  });
});

describe("filterInjectedUserMessages — early return when no user_message events (Branch 219[1])", () => {
  it("keeps all response_item user messages when no user_message events were seen", async () => {
    const lines = [
      sessionMeta({ cwd: "/work" }),
      turnCtx("gpt-5"),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-08-01T10:00:02.000Z",
        payload: { type: "message", role: "user", content: "msg-1" },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-08-01T10:00:03.000Z",
        payload: { type: "message", role: "user", content: "msg-2" },
      }),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, { sessionId: "no-ev-user" });
    expect(session).not.toBeNull();
    const userMsgs = session?.messages.filter((m) => m.role === "human");
    expect(userMsgs).toHaveLength(2);
  });
});

describe("filterInjectedUserMessages — injected context removal (Branches 220-222)", () => {
  it("removes injected context messages not matched by a user_message event (Branch 222[0])", async () => {
    const lines = [
      sessionMeta({ cwd: "/work" }),
      turnCtx("gpt-5"),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-08-01T10:00:02.000Z",
        payload: { type: "user_message", message: "hello" },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-08-01T10:00:02.100Z",
        payload: { type: "message", role: "user", content: "hello" },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-08-01T10:00:02.200Z",
        payload: {
          type: "message",
          role: "user",
          content: "# AGENTS.md instructions for the session",
        },
      }),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "injected-rm",
    });
    const userMsgs = session?.messages.filter((m) => m.role === "human");
    expect(userMsgs).toHaveLength(1);
    expect(userMsgs?.[0]?.text).toBe("hello");
  });

  it("userMessageCount is normalised to emUserCount after filtering (Branch 222[0])", async () => {
    const lines = [
      sessionMeta({ cwd: "/work" }),
      turnCtx("gpt-5"),
      JSON.stringify({
        type: "event_msg",
        timestamp: "2026-08-01T10:00:02.000Z",
        payload: { type: "user_message", message: "question" },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-08-01T10:00:02.100Z",
        payload: { type: "message", role: "user", content: "question" },
      }),
      JSON.stringify({
        type: "response_item",
        timestamp: "2026-08-01T10:00:02.200Z",
        payload: {
          type: "message",
          role: "user",
          content: "<environment_context>...",
        },
      }),
      tokenCount(),
    ];
    const session = await parseCodexRollout(lines, {
      sessionId: "user-count-norm",
    });
    expect(session?.userMessages).toBe(1);
  });
});
