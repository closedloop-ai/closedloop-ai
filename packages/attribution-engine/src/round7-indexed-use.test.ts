import { describe, expect, it, vi } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import type { Node } from "./graph-model.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { EvidenceHorizon } from "./paid-witnesses.ts";
import { readLines } from "./reader.ts";
import { SegmentTape } from "./segment-tape.ts";
import { TaskOwnership } from "./task-ownership.ts";
import { TaskWrites } from "./task-writes.ts";
import { WrittenTasks } from "./written-tasks.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.L2;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

const issue = { kind: ArtifactKind.Issue, id: "ISS-41" };
const plan = { kind: ArtifactKind.Document, id: "PLN-42" };
const branch = { kind: ArtifactKind.Branch, id: "feature/changes" };
const uuid = "01000000-0000-4000-8000-000000000041";
const cwd = "/test/work";

async function readGraph(lines: Iterable<string>, harness: Harness) {
  const segmentTape = new SegmentTape();
  const graph = await buildFlow(
    readLines(lines, { harness, segmentTape }),
    harness
  );
  graph.segments = segmentTape.finish();
  return graph;
}

function claude(transcript: Transcript) {
  return readGraph(transcript.jsonl().trimEnd().split("\n"), Harness.Claude);
}

function codex(rows: [string, Record<string, unknown>][]) {
  return readGraph(
    rows.map(([type, payload]) => JSON.stringify({ type, payload })),
    Harness.Codex
  );
}

function paid(graph: Awaited<ReturnType<typeof claude>>, node: Node) {
  const request =
    graph.ledger.requests.find(({ id }) => id === node.requestId) ??
    graph.ledger.requests.at(-1);
  if (!request) {
    throw new Error("missing payer");
  }
  return new WrittenTasks(graph)
    .settle(
      [{ node, weight: 1, proofs: [] }],
      request,
      EvidenceHorizon.CompletedCapture
    )
    .map(({ recipient }) => recipient);
}

describe("round 7 indexed write use", () => {
  it.each(["scheduled", "interactive", "wrong-turn", "chat"])(
    "anchors only a provider scheduler dispatch (%s)",
    async (mode) => {
      const output =
        "Automation: Write feature docs\nAutomation ID: feature-docs-refresh\nAutomation memory: $CODEX_HOME/automations/feature-docs-refresh/memory.md\nLast run: never\n\n5. Write prose only, on the `feature/changes` branch.";
      const value = {
        id: "automation-output",
        name: "automation_update",
        namespace: "codex_app",
        output,
        internal_chat_message_metadata_passthrough: {
          turn_id: mode === "wrong-turn" ? "other" : "t",
        },
      };
      const rows: [string, Record<string, unknown>][] = [
        [
          "session_meta",
          {
            id: "worker",
            thread_source: mode === "interactive" ? "cli" : "automation",
            cwd,
          },
        ],
        ["event_msg", { type: "task_started", turn_id: "t" }],
        [
          "response_item",
          mode === "chat"
            ? {
                type: "message",
                role: "assistant",
                content: [{ type: "output_text", text: output }],
              }
            : { type: "function_call_output", ...value },
        ],
        [
          "event_msg",
          {
            type: "item_completed",
            thread_id: "worker",
            turn_id: "t",
            item: { type: "FunctionCallOutput", ...value },
          },
        ],
      ];
      const graph = await codex(rows);
      expect(new TaskOwnership(graph).at(4).assignment?.artifacts).toEqual(
        mode === "scheduled" ? [branch] : undefined
      );
    }
  );

  it("keeps a local checklist out of artifact intent while preserving an open task", async () => {
    const graph = await codex([
      ["session_meta", { id: "worker", cwd }],
      [
        "response_item",
        {
          type: "function_call",
          name: "update_plan",
          call_id: "list",
          arguments: JSON.stringify({
            plan: [{ step: "Publish", status: "in_progress" }],
          }),
        },
      ],
      [
        "response_item",
        {
          type: "function_call_output",
          call_id: "list",
          output: "Plan updated",
        },
      ],
      [
        "response_item",
        {
          type: "message",
          role: "assistant",
          phase: "final_answer",
          content: [
            { type: "output_text", text: "Paused before publication." },
          ],
        },
      ],
    ]);
    const writes = new TaskWrites(graph);
    const node = graph.nodes.find(({ stepId }) => stepId === "list")!;
    const task = writes.ownership.at(node.line);
    expect(writes.pending(node, 4)).toBe(false);
    expect(writes.complete(task, 4)).toBe(false);
  });

  it.each([true, false])(
    "recognizes a verified script upload of the task's plan (verified=%s)",
    async (verified) => {
      const capture = new Transcript("upload", 20, cwd);
      capture.user("Draft the implementation plan.");
      capture.call(
        "Bash",
        {
          command:
            "uv run --with 'mcp[cli]>=2,<3' /test/skills/upload-artifact/scripts/upload_artifact.py --file /test/work/plan.md --type IMPLEMENTATION_PLAN --verify 2>&1 | tail -30",
        },
        `    "webUrl": "https://app.closedloop.ai/org/implementation-plans/PLN-42"\n  },\n  "verify": {"expected_length": 140, "stored_content_length": 140, "returned_content_length": 140, "stored_match": ${verified}, "returned_match": true}\n}`
      );
      const graph = await claude(capture);
      expect(
        [...new TaskWrites(graph).processWrites().values()].flat()
      ).toEqual(verified ? [plan] : []);
    }
  );

  it.each([true, false])(
    "sends a source read to the later issue when its content is reused (reused=%s)",
    async (reused) => {
      const capture = new Transcript("material", 20, cwd);
      const paths =
        "Retire packages/example/access-policy.ts and packages/example/participant-transfer.ts";
      capture.user("File a follow-up issue using PLN-42.");
      capture.call(
        "mcp__closedloop__get-document",
        { documentId: "PLN-42" },
        JSON.stringify({
          id: "01000000-0000-4000-8000-000000000042",
          slug: "PLN-42",
          latestVersion: 2,
          content: paths,
        })
      );
      capture.call(
        "mcp__closedloop__create-document",
        {
          type: "ISSUE",
          content: reused ? `PLN-42: ${paths}` : "PLN-42: Schedule a meeting.",
        },
        JSON.stringify({ id: uuid, slug: "ISS-41", latestVersion: 1 })
      );
      const graph = await claude(capture);
      const source = graph.nodes.find(
        ({ tool }) => tool === "mcp__closedloop__get-document"
      )!;
      expect(paid(graph, source)).toEqual(
        reused ? [issue] : [{ kind: "Unknown" }]
      );
    }
  );

  it.each([true, false])(
    "follows a qualified PR write across worktrees (qualified=%s)",
    async (qualified) => {
      const capture = new Transcript("follow-up", 20, cwd);
      const url = "https://github.com/org/repo/pull/77";
      capture.user("Open the implementation PR.");
      capture.call(
        "Bash",
        { command: "gh pr create --repo org/repo --head feature/changes" },
        url
      );
      capture.answer("The implementation PR is open.", "end_turn");
      capture.user("Check the running verification.");
      capture.call(
        "Bash",
        {
          command: `gh pr view ${qualified ? url : "77"} --json number,url,state,headRefName`,
          workdir: "/test/another-worktree",
        },
        qualified
          ? JSON.stringify({
              number: 77,
              url,
              headRefName: branch.id,
              state: "OPEN",
            })
          : JSON.stringify({ number: 77, state: "OPEN" })
      );
      const graph = await claude(capture);
      const followUp = graph.nodes
        .filter(({ tool }) => tool === "Bash")
        .at(-1)!;
      expect(paid(graph, followUp)).toEqual(
        qualified ? [branch] : [{ kind: "Unknown" }]
      );
    }
  );

  it.each(["transition", "wrong-id", "no-change", "unconfirmed"])(
    "requires the same returned ID and slug on an equal-version status update (%s)",
    async (mode) => {
      const capture = new Transcript("status", 20, cwd);
      capture.user("Move ISS-41 through the review gate.");
      capture.call(
        "mcp__closedloop__get-document",
        { documentId: "ISS-41" },
        JSON.stringify({
          id: uuid,
          slug: "ISS-41",
          status: "IN_REVIEW",
          latestVersion: 4,
        })
      );
      capture.call(
        "mcp__closedloop__update-document",
        { documentId: "ISS-41", expectedStatus: "IN_REVIEW", status: "DONE" },
        JSON.stringify({
          id:
            mode === "wrong-id" ? "01000000-0000-4000-8000-000000000099" : uuid,
          slug: "ISS-41",
          status: "DONE",
          latestVersion: 4,
          ...(mode === "unconfirmed" ? {} : { changed: mode !== "no-change" }),
        })
      );
      const graph = await claude(capture);
      expect(
        [...new TaskWrites(graph).processWrites().values()].flat()
      ).toEqual(mode === "transition" ? [issue] : []);
    }
  );

  it.each([true, false])(
    "links a commissioned approval check to its new follow-up issue (approved=%s)",
    async (approved) => {
      const capture = new Transcript("approval", 20, cwd);
      capture.user(
        "Confirm PLN-42 reads APPROVED. File the follow-up ticket the plan calls for."
      );
      capture.call(
        "mcp__closedloop__get-document",
        { documentId: "PLN-42" },
        JSON.stringify({
          id: "01000000-0000-4000-8000-000000000042",
          slug: "PLN-42",
          status: approved ? "APPROVED" : "DRAFT",
          latestVersion: 2,
        })
      );
      capture.call(
        "mcp__closedloop__create-document",
        { type: "ISSUE", content: "Follow up on PLN-42." },
        JSON.stringify({ id: uuid, slug: "ISS-41", latestVersion: 1 })
      );
      const lines = capture.jsonl().trimEnd().split("\n");
      const prompt = JSON.parse(lines[0] ?? "{}");
      lines[0] = JSON.stringify({
        ...prompt,
        isMeta: true,
        isSidechain: true,
        origin: { kind: "coordinator" },
        message: {
          content:
            "The coordinator sent a message while you were working:\nConfirm PLN-42 reads APPROVED. File the follow-up ticket the plan calls for.",
        },
      });
      const graph = await readGraph(lines, Harness.Claude);
      const source = graph.nodes.find(
        ({ tool }) => tool === "mcp__closedloop__get-document"
      )!;
      expect(paid(graph, source)).toEqual(
        approved ? [issue] : [{ kind: "Unknown" }]
      );
    }
  );

  it.each([true, false])(
    "binds a distinctive source finding reproduced in the uploaded plan (reused=%s)",
    async (reused) => {
      const capture = new Transcript("plan-use", 20, cwd);
      const symbol = "GitHubSinglePullRequestResult";
      capture.user("Inspect the input adapter for this task.");
      capture.call(
        "Bash",
        { command: `git grep -n ${symbol} -- packages/example/pull.ts` },
        `packages/example/pull.ts:41:export type ${symbol} = { id: string };`
      );
      capture.call(
        "Read",
        { file_path: "/test/work/plan.md" },
        reused
          ? `The input uses ${symbol} in the read adapter.`
          : "The input uses the current adapter."
      );
      capture.call(
        "Bash",
        {
          command:
            "python3 /test/skills/upload-artifact/scripts/upload_artifact.py --file /test/work/plan.md --type IMPLEMENTATION_PLAN --verify",
        },
        JSON.stringify({
          document: {
            slug: "PLN-42",
            webUrl: "https://app.closedloop.ai/org/implementation-plans/PLN-42",
          },
          verify: {
            expected_length: 140,
            stored_content_length: 140,
            returned_content_length: 140,
            stored_match: true,
            returned_match: true,
          },
        })
      );
      const graph = await claude(capture);
      const source = graph.nodes.find(({ tool }) => tool === "Bash")!;
      expect(paid(graph, source)).toEqual(
        reused ? [plan] : [{ kind: "Unknown" }]
      );
    }
  );

  it.each([true, false])(
    "rebinds post-gap reads only to an exact staged path (matching=%s)",
    async (matching) => {
      const capture = new Transcript("post-gap", 20, cwd);
      capture.user("Update the branch configuration.");
      capture.call(
        "Read",
        {
          file_path: matching
            ? "/test/work/config.json"
            : "/test/work/other.json",
        },
        "{ enabled: true }"
      );
      capture.call(
        "Bash",
        {
          command:
            "git add config.json && git commit -m 'Update configuration'",
        },
        "[feature/changes aaaaaaa] Update configuration"
      );
      const lines = capture.jsonl().trimEnd().split("\n");
      lines.splice(1, 0, "{cut");
      const graph = await readGraph(lines, Harness.Claude);
      const source = graph.nodes.find(({ tool }) => tool === "Read")!;
      expect(paid(graph, source)).toEqual([branch]);
    }
  );

  it.each([true, false])(
    "settles an equal-version transition only on its exact later readback (matched=%s)",
    async (matched) => {
      const capture = new Transcript("status-readback", 20, cwd);
      capture.user("Finalize ISS-41 and verify the result.");
      const fields = { id: uuid, slug: "ISS-41", latestVersion: 4 };
      capture.call(
        "mcp__closedloop__get-document",
        { documentId: "ISS-41" },
        JSON.stringify({
          ...fields,
          status: "IN_REVIEW",
          updatedAt: "2026-01-01T00:00:00.000Z",
        })
      );
      capture.call(
        "mcp__closedloop__update-document",
        { documentId: "ISS-41", expectedStatus: "IN_REVIEW", status: "DONE" },
        JSON.stringify({
          ...fields,
          status: "DONE",
          updatedAt: "2026-01-01T00:01:00.000Z",
        })
      );
      capture.call(
        "mcp__closedloop__get-document",
        { documentId: "ISS-41" },
        JSON.stringify({
          ...fields,
          status: "DONE",
          updatedAt: matched
            ? "2026-01-01T00:01:00.000Z"
            : "2026-01-01T00:02:00.000Z",
        })
      );
      const graph = await claude(capture);
      const update = graph.nodes.find(
        ({ tool }) => tool === "mcp__closedloop__update-document"
      )!;
      const writes = new TaskWrites(graph);
      expect(writes.forCall(update, update.resultLine!)).toEqual([]);
      expect(
        writes
          .forCall(update, Number.POSITIVE_INFINITY)
          .map(({ artifact }) => artifact)
      ).toEqual(matched ? [issue] : []);
    }
  );

  it.each(["writer", "separate-sha", "read-only"])(
    "requires an exact same-task writer for a standalone SHA check (%s)",
    async (mode) => {
      const capture = new Transcript("verify-sha", 20, cwd);
      const before = "a".repeat(40);
      const after = "b".repeat(40);
      capture.user("Verify the implementation commit.");
      capture.call(
        "Bash",
        { command: "git switch feature/changes" },
        "Switched to branch 'feature/changes'"
      );
      if (mode !== "read-only") {
        capture.call("Bash", { command: "git rev-parse HEAD" }, before);
        capture.call(
          "Bash",
          {
            command:
              "git add file.ts && git commit -qm fix && git rev-parse HEAD",
          },
          after
        );
      }
      const checked = mode === "separate-sha" ? "c".repeat(40) : after;
      capture.call(
        "Bash",
        { command: `git rev-parse --verify ${checked}^{commit}` },
        checked
      );
      const graph = await claude(capture);
      const verify = graph.nodes.filter(({ tool }) => tool === "Bash").at(-1)!;
      expect(paid(graph, verify)).toEqual(
        mode === "writer" ? [branch] : [{ kind: "Unknown" }]
      );
    }
  );
});
