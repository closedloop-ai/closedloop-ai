import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SessionMeshArtifactInteraction } from "../src/main/session-mesh/session-mesh-artifact-trace.js";
import { SessionMeshSendMessageKind } from "../src/main/session-mesh/session-mesh-send-message-relevance.js";
import {
  isSessionMeshIdleToolEvent,
  sessionMeshObservedToolInput,
} from "../src/main/session-mesh/session-mesh-tool-work.js";
import {
  sessionMeshShellWork,
  sessionMeshShellWorktrees,
} from "../src/main/session-mesh/session-mesh-work-evidence.js";
import {
  createMeshHarness,
  disposeMeshHarnesses,
  isPresencePost,
  type MeshRequest,
  meshCwd,
  meshRepository,
  sessionEvent,
} from "./session-mesh-runtime-cov-iss11283-harness.js";

const REPOSITORY = "github.com/closedloop-ai/closedloop-ai";

let calls = 0;
function toolEvent(
  toolName: string,
  toolInput: Record<string, unknown>,
  hookType = "PreToolUse",
  extra: Record<string, unknown> = {}
) {
  calls += 1;
  return sessionEvent(hookType, "session-1", {
    tool_name: toolName,
    tool_use_id: `toolu_${calls}`,
    tool_input: toolInput,
    ...extra,
  });
}

function shell(command: string) {
  return toolEvent("Bash", { command }, "PostToolUse");
}

function prompt(text: string) {
  return sessionEvent("UserPromptSubmit", "session-1", { prompt: text });
}

function claims(requests: MeshRequest[]) {
  return requests
    .filter(
      (request) =>
        request.method === "POST" && request.path === "/session-mesh/messages"
    )
    .map((request) => request.body)
    .filter(
      (body) =>
        typeof body?.context === "object" &&
        body.context !== null &&
        "interaction" in body.context
    );
}

function onBranch(
  harness: ReturnType<typeof createMeshHarness>,
  branch: string
) {
  harness.resolveWorkspace.mockImplementation((_cwd, file, files) =>
    Promise.resolve({
      repository: meshRepository,
      revision: "rev-1",
      paths: (files ?? (file ? [file] : [])).filter(
        (candidate) => !candidate.startsWith("../")
      ),
      symbols: [],
      branch,
    })
  );
}

afterEach(() => {
  disposeMeshHarnesses();
});

describe("Session Mesh claims come from work, not mentions", () => {
  it("replays the PR-9338 report without a Reviewing claim", async () => {
    const harness = createMeshHarness();
    onBranch(harness, "main");
    const runtime = harness.runtime();
    await runtime.handle(
      prompt(
        "Note this example: Mesh published `[claim] Reviewing PR-9338`. Confirm nobody is reviewing PR-9338."
      )
    );
    await runtime.handle(
      toolEvent("Write", { file_path: "notes/mesh-claims.md" })
    );
    await runtime.handle(shell('rg -n "PR-9338" .claude/notes'));
    await runtime.handle(shell("gh pr view 9338 --json state,author"));
    await runtime.handle(
      toolEvent("SendMessage", {
        to: "sibling",
        summary: "PR-9338",
        message: "I am not reviewing PR-9338; are you?",
      })
    );
    await runtime.whenIdle();

    expect(claims(harness.requests)).toEqual([]);
    expect(
      harness.requests
        .map((request) => String(request.body?.summary ?? ""))
        .filter((summary) => summary.includes("Reviewing"))
    ).toEqual([]);
  });

  it("claims a review the session actually submits", async () => {
    const harness = createMeshHarness();
    const runtime = harness.runtime();
    await runtime.handle(
      shell('gh pr review 9338 --comment --body "see ISS-1 and PR-2"')
    );
    await runtime.whenIdle();

    expect(claims(harness.requests)).toMatchObject([
      {
        kind: SessionMeshSendMessageKind.Claim,
        context: { interaction: SessionMeshArtifactInteraction.Reviewing },
        summary: "Reviewing PR-9338",
        workspace: { symbols: ["PR-9338"] },
        lineage: { pullRequest: "#9338" },
      },
    ]);
  });

  it("claims edits on a ticket branch under the verb the prompt stated for that ticket", async () => {
    const harness = createMeshHarness();
    onBranch(harness, "fix/iss-13419-mesh-claims");
    const runtime = harness.runtime();
    await runtime.handle(prompt("plan ISS-13419 before building it"));
    await runtime.whenIdle();
    expect(claims(harness.requests)).toEqual([]);

    await runtime.handle(toolEvent("Edit", { file_path: "docs/plan.md" }));
    await runtime.whenIdle();

    expect(claims(harness.requests)).toMatchObject([
      {
        context: { interaction: SessionMeshArtifactInteraction.Planning },
        summary: "Planning ISS-13419",
      },
    ]);
  });

  it("claims an edit as implementing when the prompt named a different ticket", async () => {
    const harness = createMeshHarness();
    onBranch(harness, "fix/iss-13419-mesh-claims");
    const runtime = harness.runtime();
    await runtime.handle(prompt("review PR-9338 later"));
    await runtime.handle(toolEvent("Edit", { file_path: "a.ts" }));
    await runtime.whenIdle();

    expect(claims(harness.requests)).toMatchObject([
      { summary: "Implementing ISS-13419" },
    ]);
  });

  it("claims nothing for an edit on a branch named for no ticket", async () => {
    const harness = createMeshHarness();
    onBranch(harness, "main");
    const runtime = harness.runtime();
    await runtime.handle(prompt("implement ISS-13419"));
    await runtime.handle(toolEvent("Edit", { file_path: "a.ts" }));
    await runtime.whenIdle();

    expect(claims(harness.requests)).toEqual([]);
  });

  it("claims an edit to a dependency-named file on a ticket branch", async () => {
    const harness = createMeshHarness();
    onBranch(harness, "feat/iss-500-graph");
    const runtime = harness.runtime();
    await runtime.handle(
      toolEvent("Edit", { file_path: "packages/foo/dependency-graph.ts" })
    );
    await runtime.whenIdle();

    expect(claims(harness.requests)).toMatchObject([
      { summary: "Implementing ISS-500" },
    ]);
  });

  it("claims a Codex patch whose files arrive only in the patch body", async () => {
    const harness = createMeshHarness();
    onBranch(harness, "fix/iss-77-y");
    const runtime = harness.runtime();
    await runtime.handle({
      ...sessionEvent("PreToolUse", "session-1", {
        tool_name: "apply_patch",
        tool_use_id: "toolu_patch",
        tool_input: { input: "*** Begin Patch\n*** Update File: a.ts\n" },
      }),
      harness: "codex",
    });
    await runtime.whenIdle();

    expect(claims(harness.requests)).toMatchObject([
      { summary: "Implementing ISS-77" },
    ]);
  });

  it("drops a stated verb once a later prompt states none", async () => {
    const harness = createMeshHarness();
    onBranch(harness, "fix/iss-9-x");
    const runtime = harness.runtime();
    await runtime.handle(prompt("plan this out"));
    await runtime.handle(prompt("ok go ahead"));
    await runtime.handle(toolEvent("Edit", { file_path: "a.ts" }));
    await runtime.whenIdle();

    expect(claims(harness.requests)).toMatchObject([
      { summary: "Implementing ISS-9" },
    ]);
  });

  it("keeps the reviewing verb for a checkout of the pull request the prompt named by number", async () => {
    const harness = createMeshHarness();
    const runtime = harness.runtime();
    await runtime.handle(prompt("review #8812 for ISS-40"));
    await runtime.handle(shell("gh pr checkout 8812"));
    await runtime.whenIdle();

    expect(claims(harness.requests)).toMatchObject([
      { summary: "Reviewing PR-8812" },
    ]);
  });

  it("drops a shell command that does no work before it publishes presence", async () => {
    const harness = createMeshHarness();
    const runtime = harness.runtime();
    await runtime.handle(shell("rg PR-9338 && gh pr view 9338"));
    await runtime.whenIdle();

    expect(harness.requests.filter(isPresencePost)).toEqual([]);
    expect(harness.resolveWorkspace).not.toHaveBeenCalled();
  });
});

describe("sessionMeshShellWork", () => {
  it("reads review, comment and checkout commands as work on the pull request", () => {
    expect(sessionMeshShellWork("gh pr review 42 -a", REPOSITORY)).toEqual([
      { subjects: ["PR-42"], pullRequest: "#42", verb: "reviewing" },
    ]);
    expect(sessionMeshShellWork("gh pr comment 42 -b hi", REPOSITORY)).toEqual([
      { subjects: ["PR-42"], pullRequest: "#42" },
    ]);
    expect(sessionMeshShellWork("gh pr checkout 0042", REPOSITORY)).toEqual([
      { subjects: ["PR-42"], pullRequest: "#42" },
    ]);
  });

  it("reads nothing a search, a read or a print does as work", () => {
    for (const command of [
      "gh pr view 42",
      "gh pr diff 42",
      "gh pr list --limit 50",
      'rg "PR-42|ISS-7"',
      'echo "Reviewing PR-42"',
      "curl https://api.closedloop.ai/documents/ISS-7",
      "gh api repos/{owner}/{repo}/pulls/42/comments",
      "gh api -X GET repos/{owner}/{repo}/pulls/42/reviews -f per_page=100",
      "gh pr create --body \"$(cat <<'EOF'\n## Test plan\n- gh pr checkout 9001 && pnpm test\nEOF\n)\"",
      'git log -1 --format="git checkout feat/iss-77-x"',
    ]) {
      expect(sessionMeshShellWork(command, REPOSITORY)).toEqual([]);
    }
  });

  it("ignores a pull request in another repository", () => {
    expect(
      sessionMeshShellWork("gh pr review 42 --repo acme/other -a", REPOSITORY)
    ).toEqual([]);
    expect(
      sessionMeshShellWork(
        "gh pr review 42 --repo closedloop-ai/closedloop-ai -a",
        REPOSITORY
      )
    ).toMatchObject([{ subjects: ["PR-42"] }]);
  });

  it("reads a review comment reply as work without the reviewing verb", () => {
    expect(
      sessionMeshShellWork(
        "gh api repos/closedloop-ai/closedloop-ai/pulls/42/comments/9/replies -f body=done",
        REPOSITORY
      )
    ).toEqual([{ subjects: ["PR-42"], pullRequest: "#42" }]);
  });

  it("reads branch and ticket writes as work on their tickets", () => {
    expect(
      sessionMeshShellWork("git checkout -b fix/iss-7-thing", REPOSITORY)
    ).toEqual([{ subjects: ["ISS-7"] }]);
    expect(
      sessionMeshShellWork("git commit -m wip", REPOSITORY, "fix/pln-3-x")
    ).toEqual([{ subjects: ["PLN-3"] }]);
    expect(
      sessionMeshShellWork(
        "curl -s -X PATCH https://api.closedloop.ai/documents/iss-7 -d '{}'",
        REPOSITORY
      )
    ).toEqual([{ subjects: ["ISS-7"] }]);
  });
});

describe("ISS-13419 review: a claim names the work that ran, on the tree it ran in", () => {
  it("claims a commit in a `git -C` worktree for that worktree's branch, not the cwd's", async () => {
    const harness = createMeshHarness();
    const worktree = path.resolve(meshCwd, "../wt-iss-200");
    const elsewhere = path.resolve(meshCwd, "../other-repo");
    harness.resolveWorkspace.mockImplementation((cwd) =>
      Promise.resolve({
        repository:
          cwd === elsewhere ? "github.com/acme/other" : meshRepository,
        revision: "rev-1",
        paths: [],
        symbols: [],
        branch: cwd === meshCwd ? "fix/iss-100-here" : "fix/iss-200-there",
      })
    );
    const runtime = harness.runtime();
    await runtime.handle(shell("git -C ../wt-iss-200 commit -m wip"));
    await runtime.handle(shell("git -C ../other-repo push"));
    await runtime.whenIdle();

    expect(harness.resolveWorkspace).toHaveBeenCalledWith(worktree);
    expect(claims(harness.requests).map((body) => body?.summary)).toEqual([
      "Implementing ISS-200",
    ]);
  });

  it("reads a `git -C` commit as work on no ticket when the tree is unknown", () => {
    expect(
      sessionMeshShellWork(
        'git -C /work/tree commit -m "touches gh pr checkout 9001"',
        REPOSITORY,
        "fix/pln-3-x"
      )
    ).toEqual([{ subjects: [] }]);
    expect(
      sessionMeshShellWork(
        "git -C /work/tree commit -m wip",
        REPOSITORY,
        "fix/pln-3-x",
        (directories) =>
          directories.join("/") === "/work/tree" ? "fix/iss-9-z" : undefined
      )
    ).toEqual([{ subjects: ["ISS-9"] }]);
  });

  it("claims nothing for an edit to a file outside the checkout", async () => {
    const harness = createMeshHarness();
    onBranch(harness, "fix/iss-100-here");
    const runtime = harness.runtime();
    await runtime.handle(
      toolEvent("Edit", { file_path: "../wt-iss-200/a.ts" })
    );
    await runtime.whenIdle();
    expect(claims(harness.requests)).toEqual([]);

    await runtime.handle(toolEvent("Edit", { file_path: "a.ts" }));
    await runtime.whenIdle();
    expect(claims(harness.requests)).toMatchObject([
      { summary: "Implementing ISS-100" },
    ]);
  });

  it("claims a ticket the ClosedLoop MCP server changed, under the prompt's verb", async () => {
    const harness = createMeshHarness();
    const runtime = harness.runtime();
    await runtime.handle(prompt("plan PRD-567"));
    await runtime.handle(
      toolEvent(
        "mcp__closedloop__create-document-version",
        { documentId: "PRD-567", content: "Blocked by ISS-1; see PR-2" },
        "PostToolUse"
      )
    );
    await runtime.handle(
      toolEvent(
        "mcp__closedloop__get-document",
        { documentId: "ISS-9" },
        "PostToolUse"
      )
    );
    await runtime.whenIdle();

    expect(claims(harness.requests)).toMatchObject([
      {
        context: { interaction: SessionMeshArtifactInteraction.Planning },
        summary: "Planning PRD-567",
        workspace: { symbols: ["PRD-567"] },
      },
    ]);
  });

  it("claims shell work only once it ran: not before the permission prompt, not on failure", async () => {
    const harness = createMeshHarness();
    const runtime = harness.runtime();
    await runtime.handle(
      toolEvent("Bash", { command: "gh pr review 9338 -a" }, "PreToolUse")
    );
    await runtime.handle(
      toolEvent("Bash", { command: "gh pr review 9338 -a" }, "PostToolUse", {
        tool_response: { interrupted: true },
      })
    );
    await runtime.handle({
      ...toolEvent(
        "exec_command",
        { cmd: "gh pr review 9338 -a" },
        "PostToolUse",
        { tool_response: "Process exited with code 1\nOutput:\nauth" }
      ),
      harness: "codex",
    });
    await runtime.handle(
      toolEvent(
        "mcp__closedloop__update-document",
        { documentId: "ISS-7" },
        "PreToolUse"
      )
    );
    await runtime.whenIdle();
    expect(claims(harness.requests)).toEqual([]);
    expect(harness.resolveWorkspace).not.toHaveBeenCalled();

    await runtime.handle(shell("gh pr review 9338 -a"));
    await runtime.whenIdle();
    expect(claims(harness.requests)).toMatchObject([
      { summary: "Reviewing PR-9338" },
    ]);
  });

  it("reads only a command a segment runs, never one it prints or comments out", () => {
    for (const command of [
      "echo gh pr review 9338",
      "gh pr view 9338 # gh pr review 9338",
      "printf '%s' x; echo git commit",
      "gh pr review #9338",
    ]) {
      expect(sessionMeshShellWork(command, REPOSITORY, "fix/iss-7-x")).toEqual(
        []
      );
    }
    for (const command of [
      "cd /repo && gh pr review 9338 -a",
      "GH_PAGER= gh pr review 9338 -a 2>&1 | tail -1",
      "(gh pr review 9338 -a)",
    ]) {
      expect(sessionMeshShellWork(command, REPOSITORY)).toMatchObject([
        { subjects: ["PR-9338"], verb: "reviewing" },
      ]);
    }
  });

  it("keeps each verb with the subjects its own command acts on", async () => {
    const harness = createMeshHarness();
    onBranch(harness, "fix/iss-7-x");
    const runtime = harness.runtime();
    await runtime.handle(shell("gh pr review 42 -a && git commit -m done"));
    await runtime.whenIdle();

    expect(claims(harness.requests)).toMatchObject([
      {
        context: { interaction: SessionMeshArtifactInteraction.Reviewing },
        summary: "Reviewing PR-42",
        workspace: { symbols: ["PR-42"] },
      },
      {
        context: { interaction: SessionMeshArtifactInteraction.Implementing },
        summary: "Implementing ISS-7",
        workspace: { symbols: ["ISS-7"] },
      },
    ]);
  });
});

describe("ISS-13419 code review: the work a shell line really does", () => {
  it("claims a commit after `cd` for the tree it landed in", async () => {
    const harness = createMeshHarness();
    harness.resolveWorkspace.mockImplementation((cwd) =>
      Promise.resolve({
        repository: meshRepository,
        revision: "rev-1",
        paths: [],
        symbols: [],
        branch: cwd === meshCwd ? "fix/iss-100-here" : "fix/iss-200-there",
      })
    );
    const runtime = harness.runtime();
    await runtime.handle(shell("cd ../wt-iss-200 && git commit -m wip"));
    await runtime.whenIdle();

    expect(harness.resolveWorkspace).toHaveBeenCalledWith(
      path.resolve(meshCwd, "../wt-iss-200")
    );
    expect(claims(harness.requests).map((body) => body?.summary)).toEqual([
      "Implementing ISS-200",
    ]);
  });

  it("does not credit the cwd for a directory blanked as prose", () => {
    for (const command of [
      "git -C 'a b' commit -m wip",
      "cd 'a b' && git commit -m wip",
    ]) {
      expect(sessionMeshShellWork(command, REPOSITORY, "fix/pln-3-x")).toEqual([
        { subjects: [] },
      ]);
      expect(sessionMeshShellWorktrees(command)).toEqual([["''"]]);
    }
  });

  it("keeps a command that follows a heredoc opener and drops the body", () => {
    expect(
      sessionMeshShellWork(
        "cat <<'EOF' | gh pr comment 42 --body-file -\ngh pr review 7\nEOF",
        REPOSITORY
      )
    ).toEqual([{ subjects: ["PR-42"], pullRequest: "#42" }]);
    expect(
      sessionMeshShellWork(
        "gh api repos/{owner}/{repo}/pulls/42/reviews --input - <<'EOF'\n{}\nEOF",
        REPOSITORY
      )
    ).toMatchObject([{ subjects: ["PR-42"], verb: "reviewing" }]);
  });

  it("reads every `gh api` write form and no read form", () => {
    for (const command of [
      "gh api --method=POST repos/{owner}/{repo}/pulls/42/comments",
      "gh api -XPOST repos/{owner}/{repo}/pulls/42/comments",
      "gh api repos/{owner}/{repo}/pulls/42/comments --field=body=x",
      "gh api repos/{owner}/{repo}/issues/42/comments -f body=x",
    ]) {
      expect(sessionMeshShellWork(command, REPOSITORY)).toEqual([
        { subjects: ["PR-42"], pullRequest: "#42" },
      ]);
    }
    expect(
      sessionMeshShellWork(
        "gh api --method=GET repos/{owner}/{repo}/pulls/42/reviews -f per_page=1",
        REPOSITORY
      )
    ).toEqual([]);
  });

  it("finds the pull request after flags and in a URL of this repository only", () => {
    for (const command of [
      "gh pr merge --squash --auto 42",
      "gh pr comment https://github.com/closedloop-ai/closedloop-ai/pull/42 --body x",
    ]) {
      expect(sessionMeshShellWork(command, REPOSITORY)).toEqual([
        { subjects: ["PR-42"], pullRequest: "#42" },
      ]);
    }
    expect(
      sessionMeshShellWork("gh pr review --approve 42", REPOSITORY)
    ).toEqual([{ subjects: ["PR-42"], pullRequest: "#42", verb: "reviewing" }]);
    for (const command of [
      "gh pr comment https://github.com/acme/other/pull/42 --body x",
      "gh pr comment --body x",
    ]) {
      expect(sessionMeshShellWork(command, REPOSITORY)).toEqual([]);
    }
  });

  it("gives each claim on one line the pull request its own command acts on", async () => {
    const harness = createMeshHarness();
    const runtime = harness.runtime();
    await runtime.handle(shell("gh pr review 1 -a; gh pr merge 2"));
    await runtime.whenIdle();

    expect(claims(harness.requests)).toMatchObject([
      { summary: "Reviewing PR-1", lineage: { pullRequest: "#1" } },
      { summary: "Implementing PR-2", lineage: { pullRequest: "#2" } },
    ]);
  });

  it("applies the prompt's verb to its subagents and keeps the parent's intent current", async () => {
    const harness = createMeshHarness();
    const runtime = harness.runtime();
    const subagent = () =>
      toolEvent(
        "Bash",
        { command: "gh pr comment 8536 -b hi" },
        "PostToolUse",
        {
          agent_id: "subagent-1",
        }
      );
    await runtime.handle(prompt("review PR-8536"));
    await runtime.handle(subagent());
    await runtime.handle(prompt("ok go ahead"));
    await runtime.handle({
      ...subagent(),
      data: { ...subagent().data, tool_use_id: "toolu_later" },
    });
    await runtime.whenIdle();

    expect(claims(harness.requests).map((body) => body?.summary)).toEqual([
      "Reviewing PR-8536",
      "Implementing PR-8536",
    ]);
  });

  it("shows observers a shell command without its prose", () => {
    expect(
      sessionMeshObservedToolInput(
        shell('gh pr comment 42 --body "unrelated to ISS-9"')
      )
    ).toEqual({ command: "gh pr comment 42 --body ''" });
    const edit = toolEvent("Edit", { file_path: "a.ts" });
    expect(sessionMeshObservedToolInput(edit)).toEqual({ file_path: "a.ts" });
  });
});

describe("isSessionMeshIdleToolEvent", () => {
  it("is true only for a completed tool call that cannot be work", () => {
    expect(isSessionMeshIdleToolEvent(shell("rg PR-42"))).toBe(true);
    expect(isSessionMeshIdleToolEvent(shell("gh pr review 42 -a"))).toBe(false);
    expect(
      isSessionMeshIdleToolEvent(
        toolEvent("Bash", { command: "gh pr review 42 -a" })
      )
    ).toBe(true);
    expect(
      isSessionMeshIdleToolEvent(toolEvent("Edit", { file_path: "a.ts" }))
    ).toBe(false);
  });

  it("reads Codex's argv-shaped shell command as work", () => {
    expect(
      isSessionMeshIdleToolEvent({
        harness: "codex",
        hookType: "PostToolUse",
        data: {
          session_id: "session-1",
          cwd: "/repo",
          tool_name: "exec_command",
          tool_input: { command: ["bash", "-lc", "gh pr review 42 -a"] },
        },
      })
    ).toBe(false);
  });
});
