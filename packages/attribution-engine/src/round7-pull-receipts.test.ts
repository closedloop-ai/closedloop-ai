import { describe, expect, it } from "vitest";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { SegmentTape } from "./segment-tape.ts";
import { TaskWrites } from "./task-writes.ts";

const pull = { kind: ArtifactKind.PullRequest, repo: "org/repo", id: "41" };
const branch = { kind: ArtifactKind.Branch, id: "feature/display" };
const url = "https://github.com/org/repo/pull/41";
const head = JSON.stringify({ number: 41, url, headRefName: branch.id });
const view = `gh pr view ${url} --json number,url,headRefName`;

function item(payload: Record<string, unknown>) {
  return { type: "response_item", payload };
}

function call(
  callId: string,
  name: string,
  args: Record<string, unknown>,
  namespace?: string
) {
  return item({
    type: "function_call",
    call_id: callId,
    name,
    arguments: JSON.stringify(args),
    namespace,
  });
}

function output(callId: string, text: string) {
  return item({ type: "function_call_output", call_id: callId, output: text });
}

function toolOutput(value: unknown) {
  return `Wall time: 1 seconds\nOutput:\n${JSON.stringify(value)}`;
}

function wrapped(source: string, values: unknown[]) {
  return [
    item({
      type: "custom_tool_call",
      call_id: "wrap",
      name: "exec",
      input: source,
    }),
    item({
      type: "custom_tool_call_output",
      call_id: "wrap",
      output: [
        "Script completed",
        ...values.map((value) => JSON.stringify(value)),
      ].map((text) => ({ type: "input_text", text })),
    }),
  ];
}

async function settle(
  rows: Record<string, unknown>[],
  harness: Harness = Harness.Codex
) {
  const tape = new SegmentTape();
  const graph = await buildFlow(
    readLines(
      rows.map((row) => JSON.stringify(row)),
      { harness, segmentTape: tape }
    ),
    harness
  );
  graph.segments = tape.finish();
  return { graph, writes: new TaskWrites(graph) };
}

describe("round 7 PR receipts", () => {
  it.each([true, false])(
    "binds a terminal view only to its own poll (matching=%s)",
    async (matching) => {
      const { writes } = await settle([
        call("view", "exec_command", { cmd: view }),
        output("view", "Process running with session ID 86773\nOutput:\n"),
        call("poll", "write_stdin", {
          session_id: matching ? 86_773 : 53_513,
          chars: "",
        }),
        output("poll", `Process exited with code 0\nOutput:\n${head}`),
      ]);
      expect(writes.canonical(pull, 1, 3)).toBeUndefined();
      expect(writes.canonical(pull, 1, 4)).toEqual(
        matching ? branch : undefined
      );
    }
  );

  it.each([true, false])(
    "accepts only the matching indexed wrapper member (matching=%s)",
    async (matching) => {
      const source = `const rs = await Promise.all([tools.exec_command({cmd:"git status"}), tools.exec_command({cmd:${JSON.stringify(view)}})]); rs.forEach((x,i)=>text(JSON.stringify({i,exit_code:x.exit_code,output:x.output})));`;
      const { writes } = await settle(
        wrapped(source, [
          { i: 0, exit_code: 0, output: "clean" },
          { i: matching ? 1 : 0, exit_code: 0, output: head },
        ])
      );
      expect(writes.canonical(pull, 1, 2)).toEqual(
        matching ? branch : undefined
      );
    }
  );

  it("leaves conflicting PR heads unresolved across wrapper and native reads", async () => {
    const { writes } = await settle([
      ...wrapped(
        `const r = await tools.exec_command({cmd:${JSON.stringify(view)}});text(r);`,
        [{ exit_code: 0, output: head }]
      ),
      call("other", "exec_command", { cmd: view }),
      output(
        "other",
        JSON.stringify({ number: 41, url, headRefName: "feature/other" })
      ),
    ]);
    expect(writes.canonical(pull, 1, 2)).toEqual(branch);
    expect(writes.canonical(pull, 1, 4)).toBeUndefined();
  });

  it.each([true, false])(
    "requires the PATCH receipt's exact comment and repository (matching=%s)",
    async (matching) => {
      const { graph, writes } = await settle(
        wrapped(
          'const r = await tools.exec_command({cmd:"gh api repos/org/repo/issues/comments/55 -X PATCH -F body=@/tmp/body"});text(r);',
          [
            {
              exit_code: 0,
              output: JSON.stringify({
                id: matching ? 55 : 56,
                updated_at: "2026-01-01T00:00:00Z",
                html_url: `${url}#issuecomment-55`,
              }),
            },
          ]
        )
      );
      expect(
        writes.forCall(graph.nodes[0]!, 2).map(({ artifact }) => artifact)
      ).toEqual(matching ? [pull] : []);
    }
  );

  it.each(["COMMENTED", "PENDING", "wrong-thread", "chat", "wrong-id"])(
    "requires a completed review and terminal matching readback (%s)",
    async (mode) => {
      const args = {
        repo_full_name: "org/repo",
        pr_number: 41,
        action: "COMMENT",
      };
      const ack = { success: true, review_id: 55 };
      const { graph, writes } = await settle([
        { type: "session_meta", payload: { id: "owner", cwd: "/test" } },
        call("review", "_add_review_to_pr", args, "mcp__codex_apps__github"),
        {
          type: "event_msg",
          payload: {
            type: "item_completed",
            thread_id: mode === "wrong-thread" ? "other" : "owner",
            item: {
              type: "McpToolCall",
              id: "review",
              server: "codex_apps",
              tool: "github_add_review_to_pr",
              arguments: args,
              status: "completed",
              result: { structuredContent: ack, isError: false },
            },
          },
        },
        output("review", toolOutput(ack)),
        call(
          "fetch",
          "_fetch_pr_comments",
          { repo_full_name: "org/repo", pr_number: 41 },
          "mcp__codex_apps__github"
        ),
        mode === "chat"
          ? item({
              type: "message",
              role: "assistant",
              content: [
                { type: "output_text", text: `Review 55 landed at ${url}` },
              ],
            })
          : output(
              "fetch",
              toolOutput({
                comments: [
                  {
                    id: mode === "wrong-id" ? 56 : 55,
                    url: `${url}#pullrequestreview-55`,
                    review: mode,
                  },
                ],
              })
            ),
      ]);
      const owner = graph.nodes.find(({ stepId }) => stepId === "review")!;
      expect(writes.forCall(owner, 4)).toEqual([]);
      expect(writes.forCall(owner, 6).map(({ artifact }) => artifact)).toEqual(
        mode === "COMMENTED" ? [pull] : []
      );
    }
  );

  it.each([
    "matching",
    "conflicting-output",
    "conflicting-native",
    "incomplete",
  ])(
    "qualifies an ID-only connector reply and rejects conflicting acknowledgments (%s)",
    async (mode) => {
      const args = {
        repo_full_name: "org/repo",
        pr_number: 41,
        comment_id: 55,
        comment: "Please address the check.",
      };
      const ack = { id: 56 };
      const { graph, writes } = await settle([
        { type: "session_meta", payload: { id: "owner", cwd: "/test" } },
        call(
          "reply",
          "_reply_to_review_comment",
          args,
          "mcp__codex_apps__github"
        ),
        {
          type: "event_msg",
          payload: {
            type: "item_completed",
            thread_id: "owner",
            item: {
              type: "McpToolCall",
              id: "reply",
              server: "codex_apps",
              tool: "github.reply_to_review_comment",
              arguments: args,
              status: mode === "incomplete" ? "in_progress" : "completed",
              result: {
                content: [
                  {
                    type: "text",
                    text:
                      mode === "conflicting-native"
                        ? JSON.stringify({ id: 57 })
                        : "Action completed.",
                  },
                ],
                structuredContent: ack,
                isError: false,
              },
            },
          },
        },
        output(
          "reply",
          toolOutput({ id: mode === "conflicting-output" ? 57 : 56 })
        ),
      ]);
      const owner = graph.nodes.find(({ stepId }) => stepId === "reply")!;
      expect(writes.forCall(owner, 4).map(({ artifact }) => artifact)).toEqual(
        mode === "matching" ? [pull] : []
      );
    }
  );

  it.each([false, true])(
    "binds bounded Claude creation to the explicit head (dry run=%s)",
    async (dryRun) => {
      const { writes } = await settle(
        [
          {
            type: "assistant",
            sessionId: "claude",
            cwd: "/test",
            message: {
              content: [
                {
                  type: "tool_use",
                  id: "create",
                  name: "Bash",
                  input: {
                    command: `G=/tmp/metadata; node /test/skills/vibe/scripts/run-bounded.mjs 180 gh pr create --repo org/repo --head feature/display --body-file $G/body${dryRun ? " --dry-run" : ""} 2>&1`,
                  },
                },
              ],
            },
          },
          {
            type: "user",
            sessionId: "claude",
            cwd: "/test",
            message: {
              content: [
                {
                  type: "tool_result",
                  tool_use_id: "create",
                  content: url,
                  is_error: false,
                },
              ],
            },
          },
        ],
        Harness.Claude
      );
      expect(writes.canonical(pull, 1, 2)).toEqual(dryRun ? undefined : branch);
      expect([...writes.processWrites().values()].flat()).toEqual(
        dryRun ? [] : [branch]
      );
    }
  );
});
