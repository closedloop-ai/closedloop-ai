import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { attribute, summarizeCapture } from "./attribution.ts";
import { ArtifactKind, terms } from "./evidence-terms.ts";
import { EdgeKind, NodeKind, Operation } from "./graph-model.ts";
import { localAttribution } from "./local-attribution.ts";
import { buildFlow } from "./local-graph.ts";
import {
  ContextRole,
  Harness,
  RecordKind,
  type TranscriptRecord,
  UsageSource,
} from "./model.ts";
import { readLines } from "./reader.ts";
import { Remainder } from "./recipient.ts";
import { Detector } from "./rules/detectors.ts";

describe("in-session flow", () => {
  it.each([
    { mode: "recorded material", expected: "PLN-42" },
    { mode: "different path", expected: Remainder.Unknown },
    { mode: "changed material", expected: Remainder.Unknown },
    { mode: "unverified save", expected: Remainder.Unknown },
  ])(
    "attributes a numbered file read through $mode",
    async ({ mode, expected }) => {
      const capture = new Transcript("saved-plan");
      const path = "/synthetic/plans/plan.md";
      const paragraph =
        "Reconcile the account handoff in the display plan. Verify selection changes during startup and during reconnect, including the case where the finalization prompt is still open.";
      const body = `# Display plan\n${paragraph}\n`;
      capture.user("Load the local revision.");
      capture.call("Bash", { command: `sed -n '1,999p' ${path}` }, body);
      capture.call(
        "create_document_version",
        { slug: "PLN-42", content: body },
        mode === "unverified save"
          ? "{}"
          : '{"document":{"slug":"PLN-42","version":{"number":1,"id":"version-plan"}}}'
      );
      capture.user("Compare the working draft to ISS-15 and PRD-8.");
      capture.call(
        "Bash",
        {
          command: `rg -n 'handoff' ${mode === "different path" ? "/elsewhere/plan.md" : path}`,
        },
        `2:${mode === "changed material" ? paragraph.replace("startup", "shutdown") : paragraph}\n`
      );
      const graph = await buildFlow(
        readLines(capture.jsonl().trim().split("\n")),
        Harness.Claude
      );
      const recipient = attribute(graph).rows.at(-1)?.allocations[0]?.recipient;
      expect(
        recipient && ("id" in recipient ? recipient.id : recipient.kind)
      ).toBe(expected);
    }
  );

  it.each([
    {
      api: "repos/example/display/pulls/41/comments",
      expected: {
        kind: ArtifactKind.PullRequest,
        id: "41",
        repo: "example/display",
      },
    },
    {
      api: "repos/example/display/issues/41/comments",
      expected: { kind: ArtifactKind.Branch, id: "canopy" },
    },
    {
      api: "repos/example/display/pulls/41/comments --method POST",
      expected: { kind: Remainder.Unknown },
    },
  ])(
    "uses the exact object of the read endpoint $api",
    async ({ api, expected }) => {
      const capture = new Transcript("pr-api", 20, "/repo");
      capture.user("Read the display checks.");
      capture.call(
        "Bash",
        { command: "git switch canopy" },
        "Switched to branch 'canopy'"
      );
      capture.call(
        "Bash",
        { command: `gh api ${api} --jq '.[].body'` },
        "The comparison fixture passed."
      );
      const graph = await buildFlow(
        readLines(capture.jsonl().trim().split("\n")),
        Harness.Claude
      );
      const node = graph.nodes.at(-1);
      expect(
        node && localAttribution(graph).get(node.index)?.[0]?.recipient
      ).toEqual(expected);
    }
  );

  it("indexes artifacts in appearance order, symbols by case and files by full path", () => {
    expect(
      terms(
        "ISS-900 ISS-100 ISS-900 PRD-4 readCount ReadCount a/index.ts b/index.ts",
        "/repo"
      )
    ).toEqual({
      artifacts: [
        { id: "ISS-900", kind: ArtifactKind.Issue },
        { id: "ISS-100", kind: ArtifactKind.Issue },
        { id: "PRD-4", kind: ArtifactKind.Document },
      ],
      names: ["readCount", "ReadCount"],
      paths: ["/repo/a/index.ts", "/repo/b/index.ts"],
    });
  });

  it("finds references after opaque text without treating token suffixes as paths", () => {
    const opaque = "a".repeat(80_000);
    expect(
      terms(
        `${opaque} https://github.com/example/example/pull/72 src/demo.ts`,
        "/repo"
      )
    ).toMatchObject({
      artifacts: [
        { kind: ArtifactKind.PullRequest, id: "72", repo: "example/example" },
      ],
      paths: ["/repo/src/demo.ts"],
    });
  });

  it("connects reads to edits after observing results and excludes setup names and a failed producer", async () => {
    const graph = await buildFlow(
      [
        context(1, ContextRole.Setup, "setupName"),
        call(2, "earlier", "Read", { file_path: "src/file.ts" }),
        result(3, "earlier", "onlyEarlier setupName"),
        call(4, "failed", "Read", { file_path: "src/file.ts" }),
        result(5, "failed", "onlyFailed", true),
        context(6, ContextRole.Assistant, "onlyEarlier onlyFailed setupName"),
        call(7, "edit", "Edit", {
          file_path: "src/file.ts",
          new_string: "onlyEarlier",
        }),
        result(8, "edit", "saved"),
        call(9, "different", "Read", { file_path: "src/file.ts" }, "/other"),
      ],
      Harness.Claude
    );
    expect(graph.nodes.map(({ stepId, kind }) => stepId ?? kind)).toEqual([
      "earlier",
      "failed",
      NodeKind.Answer,
      "edit",
      "different",
    ]);
    expect(graph.edges).toEqual([
      { from: 0, to: 1, kind: EdgeKind.File, weight: 1 },
      { from: 0, to: 2, kind: EdgeKind.Name, weight: 1 },
      { from: 2, to: 3, kind: EdgeKind.Name, weight: 1 },
      { from: 0, to: 3, kind: EdgeKind.File, weight: 1 },
    ]);
    expect(graph.nodes[3]).toMatchObject({
      operation: Operation.Edit,
      produces: { paths: ["/repo/src/file.ts"] },
    });
  });

  it("aliases Claude summary terms to their prior producer and never treats the summary as work", async () => {
    const graph = await buildFlow(
      [
        context(1, ContextRole.Assistant, "retainedName droppedName"),
        { line: 2, kind: RecordKind.Compact, retainedIds: [] },
        context(3, ContextRole.Summary, "retainedName neverProduced"),
        call(4, "first-use", "Edit", {
          new_string: "retainedName droppedName neverProduced",
        }),
      ],
      Harness.Claude
    );
    expect(graph.nodes).toHaveLength(2);
    expect(graph.edges).toEqual([
      { from: 0, to: 1, kind: EdgeKind.Name, weight: 1 },
    ]);
  });

  it("keeps a Claude producer when compaction explicitly preserves its assistant UUID", async () => {
    const lines = [
      {
        type: "assistant",
        uuid: "retained",
        message: {
          id: "request-1",
          usage: { output_tokens: 2 },
          content: [{ type: "text", text: "preservedAnswer" }],
        },
      },
      {
        type: "system",
        subtype: "compact_boundary",
        compactMetadata: { preservedMessages: { uuids: ["retained"] } },
      },
      {
        type: "assistant",
        message: {
          id: "request-2",
          usage: { output_tokens: 2 },
          content: [
            {
              type: "tool_use",
              id: "save",
              name: "Edit",
              input: { text: "preservedAnswer" },
            },
          ],
        },
      },
    ];
    const graph = await buildFlow(
      readLines(lines.map((line) => JSON.stringify(line))),
      Harness.Claude
    );
    expect(graph.edges).toContainEqual({
      from: 0,
      to: 1,
      kind: EdgeKind.Name,
      weight: 1,
    });
  });

  it("binds late successful pushes to pending work in the same worktree only", async () => {
    const graph = await buildFlow(
      [
        call(1, "before", "Edit", { file_path: "one.ts" }, "/repo/worktree"),
        result(2, "before", "saved"),
        call(3, "neighbor", "Edit", { file_path: "two.ts" }, "/repo/neighbor"),
        result(4, "neighbor", "saved"),
        call(
          5,
          "failed-push",
          "Bash",
          { command: "git push origin HEAD:wrong-branch" },
          "/repo/worktree"
        ),
        result(6, "failed-push", "fatal: rejected", true),
        call(
          7,
          "push",
          "Bash",
          { command: "git push origin HEAD:feature/example" },
          "/repo/worktree"
        ),
        result(8, "push", "pushed"),
        call(9, "future", "Bash", {
          command: "git worktree add -b feature/elsewhere ../elsewhere",
        }),
        result(10, "future", "created"),
        call(
          11,
          "in-new-worktree",
          "Edit",
          { file_path: "new.ts" },
          "/elsewhere"
        ),
      ],
      Harness.Claude
    );
    expect(graph.nodes.map(({ branch }) => branch?.id)).toEqual([
      "feature/example",
      undefined,
      undefined,
      "feature/example",
      undefined,
      "feature/elsewhere",
    ]);
  });

  it("leaves a checked-out branch intact when pushing a different named ref", async () => {
    const graph = await buildFlow(
      [
        call(1, "switch-main", "Bash", { command: "git switch main" }),
        result(2, "switch-main", "Switched"),
        call(3, "push-other", "Bash", {
          command: "git push origin elsewhere:other-published",
        }),
        result(4, "push-other", "Pushed"),
        call(5, "edit", "Edit", { file_path: "new.ts" }),
        result(6, "edit", "Saved"),
      ],
      Harness.Claude
    );
    expect(graph.nodes.map(({ branch }) => branch?.id)).toEqual([
      "main",
      "other-published",
      "main",
    ]);
  });

  it("stops assigning files to a named branch after an explicit detached checkout", async () => {
    const graph = await buildFlow(
      [
        call(
          1,
          "switch",
          "Bash",
          { command: "git switch feature/display" },
          "/repo"
        ),
        result(2, "switch", "Switched to branch 'feature/display'"),
        call(
          3,
          "nested-detached",
          "Bash",
          { command: "git worktree add --detach nested abc123d" },
          "/repo"
        ),
        result(4, "nested-detached", "HEAD is now at abc123d"),
        call(5, "nested", "Edit", { file_path: "nested.ts" }, "/repo/nested"),
        result(6, "nested", "Saved"),
        call(7, "still-attached", "Edit", { file_path: "display.ts" }, "/repo"),
        result(8, "still-attached", "Saved"),
        call(
          9,
          "detached",
          "Bash",
          { command: "git checkout --detach abc123d" },
          "/repo"
        ),
        result(10, "detached", "HEAD is now at abc123d"),
        call(11, "later-file", "Edit", { file_path: "local.ts" }, "/repo"),
        result(12, "later-file", "Saved"),
        call(
          13,
          "restore",
          "Bash",
          { command: "git switch -c feature/finished" },
          "/repo"
        ),
        result(14, "restore", "Switched to a new branch 'feature/finished'"),
        call(15, "restored-file", "Edit", { file_path: "final.ts" }, "/repo"),
        result(16, "restored-file", "Saved"),
      ],
      Harness.Claude
    );
    expect(
      graph.nodes
        .filter(({ operation }) => operation === Operation.Edit)
        .map(({ branch }) => branch?.id)
    ).toEqual([undefined, "feature/display", undefined, "feature/finished"]);
  });

  it.each([
    {
      title: "quiet object checkout",
      command: "git checkout -q ab0cd123 && git log -1 --oneline",
      output: "ab0cd123 Saved display",
      expected: undefined,
    },
    {
      title: "native detached output",
      command: "git checkout ab0cd123",
      output: "HEAD is now at ab0cd123 Saved display",
      expected: undefined,
    },
    {
      title: "corroborated hexadecimal branch",
      command: "git checkout ab0cd123",
      output: "Switched to branch 'ab0cd123'",
      expected: "ab0cd123",
    },
    {
      title: "hexadecimal branch explicitly created",
      command: "git checkout -b ab0cd123",
      output: "Created",
      expected: "ab0cd123",
    },
    {
      title: "path restored from object",
      command: "git checkout ab0cd123 display.ts",
      output: "Updated 1 path",
      expected: "feature/display",
    },
  ])("checks $title", async ({ command, output, expected }) => {
    const graph = await buildFlow(
      [
        call(1, "switch", "Bash", { command: "git switch feature/display" }),
        result(2, "switch", "Switched to branch 'feature/display'"),
        call(3, "checkout", "Bash", { command }),
        result(4, "checkout", output),
        call(5, "edit", "Edit", { file_path: "display.ts" }),
        result(6, "edit", "Saved"),
      ],
      Harness.Claude
    );
    expect(graph.nodes.at(-1)?.branch?.id).toBe(expected);
  });

  it.each([
    { label: "default", detectors: [], branch: undefined, symbolic: undefined },
    {
      label: "enabled",
      detectors: [Detector.GitBranchReadback],
      branch: "feature/display",
      symbolic: "feature/canopy",
    },
  ])(
    "applies branch readback only where $label permits",
    async ({ detectors, branch, symbolic }) => {
      const graph = await buildFlow(
        [
          call(
            1,
            "branch-id",
            "Bash",
            { command: "git -C '/repo/active worktree' branch --show-current" },
            "/repo"
          ),
          result(2, "branch-id", "feature/display\n"),
          call(
            3,
            "confirmed",
            "Edit",
            { file_path: "display.ts" },
            "/repo/active worktree"
          ),
          result(4, "confirmed", "Saved"),
          call(
            5,
            "failed",
            "Bash",
            { command: "git branch --show-current" },
            "/repo/unconfirmed"
          ),
          result(6, "failed", "feature/display", true),
          call(
            7,
            "uncorroborated",
            "Edit",
            { file_path: "display.ts" },
            "/repo/unconfirmed"
          ),
          result(8, "uncorroborated", "Saved"),
          call(
            9,
            "mixed",
            "Bash",
            { command: "git branch --show-current && echo feature/display" },
            "/repo/another"
          ),
          result(10, "mixed", "feature/display"),
          call(
            11,
            "ambiguous",
            "Edit",
            { file_path: "display.ts" },
            "/repo/another"
          ),
          result(12, "ambiguous", "Saved"),
          call(
            13,
            "symbolic",
            "Bash",
            { command: "git symbolic-ref --short HEAD" },
            "/repo/symbolic"
          ),
          result(14, "symbolic", "feature/canopy"),
          call(
            15,
            "exact",
            "Edit",
            { file_path: "canopy.ts" },
            "/repo/symbolic"
          ),
          result(16, "exact", "Saved"),
        ],
        Harness.Claude,
        detectors
      );
      expect(
        graph.nodes
          .filter(({ operation }) => operation === Operation.Edit)
          .map(({ branch }) => branch?.id)
      ).toEqual([branch, undefined, undefined, symbolic]);
    }
  );

  it("connects typed artifact readers while excluding Claude schema vocabulary", async () => {
    const rows = [
      {
        type: "api-request-shape",
        shape: {
          tools: [
            {
              name: "hiddenTool",
              input_schema: { properties: { schemaField: { type: "string" } } },
            },
          ],
        },
      },
      {
        type: "assistant",
        message: {
          id: "request-1",
          usage: { output_tokens: 2 },
          content: [
            {
              type: "tool_use",
              id: "first",
              name: "get-document",
              input: { slug: "ISS-789" },
            },
            { type: "text", text: "schemaField" },
          ],
        },
      },
      {
        type: "user",
        message: {
          content: [
            { type: "tool_result", tool_use_id: "first", content: "ISS-789" },
          ],
        },
      },
      {
        type: "assistant",
        message: {
          id: "request-2",
          usage: { output_tokens: 2 },
          content: [
            {
              type: "tool_use",
              id: "second",
              name: "update-issue",
              input: { slug: "ISS-789", note: "schemaField" },
            },
          ],
        },
      },
    ];
    const graph = await buildFlow(
      readLines(rows.map((row) => JSON.stringify(row))),
      Harness.Claude
    );
    expect(graph.edges).toEqual([
      { from: 0, to: 2, kind: EdgeKind.IdReference, weight: 1 },
    ]);
  });

  it("uses nested MCP argument fields and FileChange map keys from a Codex rollout", async () => {
    const rows = [
      { type: "session_meta", payload: { id: "parent", cwd: "/repo" } },
      {
        type: "event_msg",
        payload: {
          type: "item_completed",
          item: {
            type: "McpToolCall",
            id: "mcp",
            server: "closedloop",
            tool: "create-document-version",
            arguments: JSON.stringify({ slug: "PRD-91", content: "hello" }),
            result: {
              structuredContent: {
                document: {
                  slug: "PRD-91",
                  version: { number: 2, id: "new-version" },
                },
              },
            },
          },
        },
      },
      {
        type: "event_msg",
        payload: {
          type: "item_completed",
          item: {
            type: "FileChange",
            id: "work",
            changes: {
              "/repo/src/example.ts": { type: "update", diff: "+line" },
            },
            status: "completed",
          },
        },
      },
      {
        type: "response_item",
        payload: {
          type: "function_call",
          call_id: "later",
          name: "read_file",
          arguments: '{"file_path":"src/example.ts"}',
        },
      },
    ];
    const graph = await buildFlow(
      readLines(rows.map((row) => JSON.stringify(row))),
      Harness.Codex
    );
    expect(graph.nodes[0]).toMatchObject({
      target: { id: "PRD-91" },
      effect: { id: "PRD-91" },
      operation: Operation.Mutate,
    });
    expect(graph.nodes[1]).toMatchObject({
      operation: Operation.Edit,
      produces: { paths: ["/repo/src/example.ts"] },
    });
    expect(graph.edges).toContainEqual({
      from: 1,
      to: 2,
      kind: EdgeKind.File,
      weight: 1,
    });
  });

  it("links a Codex child handback to the launch and binds waits by the exact task id", async () => {
    const child = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
    const rows = [
      {
        type: "response_item",
        payload: {
          type: "function_call",
          name: "spawn_agent",
          call_id: "launch",
          arguments: "{}",
        },
      },
      {
        type: "response_item",
        payload: {
          type: "function_call_output",
          call_id: "launch",
          output: JSON.stringify({
            agent_id: child,
            task_id: "task-background",
          }),
        },
      },
      {
        type: "event_msg",
        payload: {
          type: "item_completed",
          item: {
            type: "SubAgentActivity",
            id: "completed-activity",
            kind: "completed",
            agent_thread_id: child,
            agent_path: "/root/checker",
          },
        },
      },
      {
        type: "response_item",
        payload: {
          type: "agent_message",
          author: "/root/checker",
          content: [{ type: "input_text", text: "reusableResult" }],
        },
      },
      {
        type: "response_item",
        payload: {
          type: "function_call",
          name: "wait_agent",
          call_id: "waiter",
          arguments: '{"task_id":"task-background"}',
        },
      },
      {
        type: "response_item",
        payload: {
          type: "function_call",
          name: "use_answer",
          call_id: "consumer",
          arguments: '{"answer":"reusableResult"}',
        },
      },
    ];
    const graph = await buildFlow(
      readLines(rows.map((row) => JSON.stringify(row))),
      Harness.Codex
    );
    expect(graph.nodes).toHaveLength(3);
    expect(graph.edges).toContainEqual({
      from: 0,
      to: 2,
      kind: EdgeKind.Name,
      weight: 1,
    });
    expect(summarizeCapture(graph).launchFollowers).toEqual([[1, 0]]);
  });

  it("tracks explicit task scope and binds nested Codex operations to their charged wrapper", async () => {
    const graph = await buildFlow(
      [
        context(1, ContextRole.Human, "Fix ISS-900"),
        call(2, "wrapper", "exec", { raw: "run tool" }),
        {
          kind: RecordKind.Usage,
          line: 3,
          id: "payer",
          source: UsageSource.Response,
          units: { output: 3 },
        },
        {
          ...call(4, "nested", "Read", { file_path: "feature.ts" }),
          nestedIn: "wrapper",
          requestId: "other-payer",
        },
        result(5, "nested", "reason"),
        context(6, ContextRole.Human, "Do not work on ISS-900"),
        call(7, "new", "Read", { file_path: "another.ts" }),
        {
          kind: RecordKind.Usage,
          line: 8,
          id: "other-payer",
          source: UsageSource.Response,
          units: { output: 2 },
        },
      ],
      Harness.Codex
    );
    const nodes = graph.nodes.filter(({ kind }) => kind === NodeKind.Call);
    expect(nodes.map(({ requestId, scope }) => [requestId, scope?.id])).toEqual(
      [
        ["payer", "ISS-900"],
        ["payer", "ISS-900"],
        ["other-payer", undefined],
      ]
    );
  });
});

function context(
  line: number,
  role: ContextRole,
  text: string
): Extract<TranscriptRecord, { kind: typeof RecordKind.Context }> {
  return { kind: RecordKind.Context, line, role, text, cwd: "/repo" };
}

function call(
  line: number,
  id: string,
  name: string,
  args: Record<string, unknown>,
  cwd = "/repo"
): Extract<TranscriptRecord, { kind: typeof RecordKind.Call }> {
  return { kind: RecordKind.Call, line, id, name, args, cwd };
}

function result(
  line: number,
  id: string,
  text: string,
  failed = false
): TranscriptRecord {
  return {
    kind: RecordKind.Result,
    line,
    id,
    text,
    failed,
    data: {},
    cwd: "/repo",
  };
}
