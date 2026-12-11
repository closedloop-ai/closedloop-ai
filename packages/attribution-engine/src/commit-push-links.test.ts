import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { runCorpus } from "./corpus.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { Harness } from "./model.ts";
import { Remainder } from "./recipient.ts";
import { deriveAttributionFiles, deriveAttributionSession } from "./session.ts";

it("retains successful branch and worktree creation through the file spool", async () => {
  const folder = await mkdtemp(join(tmpdir(), "attribution-creation-"));
  try {
    const path = join(folder, "git-creation.jsonl");
    const capture = new Transcript("git-creation", 20, "/synthetic/repo");
    capture.call(
      "Bash",
      {
        command: "git worktree add -b feature/new /synthetic/work origin/main",
      },
      "Preparing worktree (new branch 'feature/new')\nHEAD is now at 1234abcd Example"
    );
    const jsonl = capture.jsonl();
    await writeFile(path, jsonl);
    const result = await deriveAttributionFiles({
      sources: [
        { path, harness: Harness.Claude, bytes: Buffer.byteLength(jsonl) },
      ],
      machineEvidence: [],
    });
    expect(result.events).toEqual(
      expect.arrayContaining([
        {
          kind: "branch_create",
          line: 2,
          targets: ["feature/new"],
          cwd: "/synthetic/repo",
        },
        {
          kind: "worktree_create",
          line: 2,
          targets: ["feature/new"],
          cwd: "/synthetic/work",
        },
      ])
    );
  } finally {
    await rm(folder, { force: true, recursive: true });
  }
});

describe("a recorded commit linked to a push in another capture of the run", () => {
  it("re-resolves an earlier capture using only a later session's retained publication evidence", async () => {
    const input = { harness: Harness.Codex, lines: commitCapture(false) };
    const before = await deriveAttributionSession(input);
    const published = await deriveAttributionSession({
      harness: Harness.Codex,
      lines: pushCapture(
        "push-side",
        `git push origin ${branch}`,
        codeHostPush
      ),
    });
    const replayed = await deriveAttributionSession({
      ...input,
      machineEvidence: [published.evidence],
    });
    const recipients = (session: typeof before) =>
      session.result.rows
        .find(({ request }) => request.firstLine === commitUsageLine)
        ?.allocations.map(({ recipient }) => recipient);
    expect(recipients(before)).toEqual([{ kind: Remainder.Other }]);
    expect(recipients(replayed)).toEqual([
      { kind: ArtifactKind.Branch, id: branch, repo: "example/display" },
    ]);
    expect(replayed.result.totals).toEqual(before.result.totals);
  });

  it("pays the commit's request to its branch when another capture pushes that branch", async () => {
    const rows = await commitRows([
      pushCapture("push-side", `git push origin ${branch}`, codeHostPush),
    ]);
    expect(rows.commit).toEqual([
      { kind: ArtifactKind.Branch, id: branch, repo: "example/display" },
    ]);
  });

  it("pays the commit's own branch over another branch pushed from the commit's directory", async () => {
    const rows = await commitRows(
      [pushCapture("push-side", `git push origin ${branch}`, codeHostPush)],
      true
    );
    expect(rows.commit).toEqual([
      { kind: ArtifactKind.Branch, id: branch, repo: "example/display" },
    ]);
  });

  it("keeps the commit unresolved when the same branch was published to two repositories", async () => {
    const rows = await commitRows([
      pushCapture(
        "first-repository",
        `git push origin ${branch}`,
        codeHostPush
      ),
      pushCapture(
        "second-repository",
        `git push origin ${branch}`,
        codeHostPush.replace("example/display", "example/fork")
      ),
    ]);
    expect(rows.commit).toEqual([{ kind: Remainder.Other }]);
  });

  it("leaves the commit unpaid when no capture in the run pushes its branch", async () => {
    const rows = await commitRows([
      pushCapture("push-side", `git push origin ${other}`, otherPush),
    ]);
    expect(rows.commit).toEqual([{ kind: Remainder.Other }]);
  });

  it("does not count a push of the branch to a remote that is not the code host", async () => {
    const rows = await commitRows([
      pushCapture(
        "push-side",
        `git push backup ${branch}`,
        `To /srv/mirror/display.git\n   aaaaaaaaaa..bbbbbbbbbb  ${branch} -> ${branch}`
      ),
    ]);
    expect(rows.commit).toEqual([{ kind: Remainder.Other }]);
  });
});

const branch = "feature/caption";
const other = "feature/sibling";
const cwd = "/synthetic/caption-work";
const codeHostPush = `To https://github.com/example/display.git\n   aaaaaaaaaa..bbbbbbbbbb  ${branch} -> ${branch}`;
const otherPush = `To https://github.com/example/display.git\n   cccccccccc..dddddddddd  ${other} -> ${other}`;

async function commitRows(
  sides: readonly string[][],
  pushesOtherBranch = false
): Promise<{ commit: unknown[] }> {
  const directory = await mkdtemp(join(tmpdir(), "commit-push-link-"));
  try {
    await writeFile(
      join(directory, "commit-side.jsonl"),
      commitCapture(pushesOtherBranch).join("\n")
    );
    for (const [index, lines] of sides.entries()) {
      await writeFile(join(directory, `side-${index}.jsonl`), lines.join("\n"));
    }
    const rows = await Array.fromAsync(runCorpus([directory]));
    const commitRow = rows.find(
      ({ session_id, coordinates }) =>
        session_id === "commit-side" &&
        coordinates.usage_records_1_based[0] === commitUsageLine
    );
    return {
      commit: (commitRow?.allocations ?? []).map(({ recipient }) => recipient),
    };
  } finally {
    await rm(directory, { recursive: true });
  }
}

const commitUsageLine = 8;

function commitCapture(pushesOtherBranch: boolean): string[] {
  return timed(
    [
      codex("session_meta", { id: "commit-side", cwd }),
      userMessage("Update the caption in this worktree."),
      ...shell("status", "git status --short", " M caption.ts"),
      usage(12),
      ...shell(
        "commit",
        "git add caption.ts && git commit -m Caption",
        `[${branch} bbbbbbbbbb] Caption`
      ),
      usage(24),
      ...(pushesOtherBranch
        ? [
            ...shell("push-other", `git push origin ${other}`, otherPush),
            usage(30),
          ]
        : []),
      codex("response_item", {
        type: "message",
        role: "assistant",
        phase: "final_answer",
        content: [{ type: "output_text", text: "The caption is committed." }],
      }),
      usage(36),
    ],
    0
  );
}

function pushCapture(id: string, command: string, output: string): string[] {
  return timed(
    [
      codex("session_meta", { id, cwd }),
      userMessage("Publish the caption branch."),
      ...shell("push", command, output),
      usage(10),
      codex("response_item", {
        type: "message",
        role: "assistant",
        phase: "final_answer",
        content: [{ type: "output_text", text: "Pushed." }],
      }),
      usage(14),
    ],
    30
  );
}

function shell(callId: string, command: string, output: string) {
  return [
    codex("response_item", {
      type: "function_call",
      name: "exec_command",
      call_id: callId,
      arguments: JSON.stringify({ cmd: command, workdir: cwd }),
    }),
    codex("response_item", {
      type: "function_call_output",
      call_id: callId,
      output,
    }),
  ];
}

function userMessage(text: string) {
  return codex("response_item", {
    type: "message",
    role: "user",
    content: [{ type: "input_text", text }],
  });
}

function codex(type: string, payload: Record<string, unknown>) {
  return { type, payload };
}

function usage(total: number) {
  return codex("event_msg", {
    type: "token_count",
    info: { total_token_usage: { input_tokens: total, output_tokens: total } },
  });
}

function timed(
  rows: readonly Record<string, unknown>[],
  offset: number
): string[] {
  return rows.map((row, index) =>
    JSON.stringify({
      ...row,
      timestamp: `2026-01-01T00:00:${String(offset + index).padStart(2, "0")}Z`,
    })
  );
}
