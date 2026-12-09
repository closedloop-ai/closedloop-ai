import { describe, expect, it, vi } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { Remainder } from "./recipient.ts";
import { SegmentTape } from "./segment-tape.ts";
import { TaskWrites } from "./task-writes.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.M11PrWrites;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

describe("posted PR comment, review and reply writes", () => {
  it.each(postedForms())("pays the stated head for $name", async (form) => {
    expect(await reviewPayment(form, true)).toEqual([branch]);
  });

  it.each(postedForms())(
    "pays nothing when no head is stated for $name",
    async (form) => {
      expect(await reviewPayment(form, false)).toEqual([
        { kind: Remainder.Unknown },
      ]);
    }
  );

  it("pays the stated head for a code-mode wrapper that emits its POST through a template", async () => {
    expect(await wrapperWrite(createdInline)).toEqual(branch);
  });

  it("pays nothing for a code-mode wrapper whose POST failed", async () => {
    expect(
      await wrapperWrite("gh: Validation Failed (HTTP 422)", 1)
    ).toBeUndefined();
  });

  it("gives nothing for a GET of the PR's comments", async () => {
    expect(
      await reviewPayment(
        {
          name: "a comment listing",
          command: `gh api repos/${repo}/pulls/41/comments`,
          result: JSON.stringify([createdComment]),
        },
        true
      )
    ).not.toEqual([branch]);
  });

  it.each([
    ["an HTTP failure", "gh: Validation Failed (HTTP 422)"],
    [
      "an error object",
      JSON.stringify({
        message: "Not Found",
        documentation_url: "https://docs.github.com/rest",
      }),
    ],
  ])("gives nothing for a failed post (%s)", async (_, result) => {
    expect(
      await reviewPayment(
        {
          name: "failed inline comment",
          command: inlinePost,
          result,
        },
        true
      )
    ).not.toEqual([branch]);
  });

  it("pays findings given only in chat to Other", async () => {
    const capture = new Transcript("chat-review", 20, "/synthetic/repo");
    capture.user("Review pull request 41.");
    capture.call("Bash", { command: view }, head);
    capture.call(
      "Bash",
      { command: `gh pr diff ${url}` },
      "diff --git a/a.ts b/a.ts"
    );
    capture.answer(
      "Two findings: the null check in a.ts is missing, and the test does not cover it.",
      "end_turn"
    );
    const rows = await rowsOf(capture);
    expect(
      rows.map(({ allocations }) =>
        allocations.map(({ recipient }) => recipient)
      )
    ).toEqual([[other], [other], [other]]);
  });
});

const other = { kind: Remainder.Other };
const dollar = "$";
const repo = "example/display";
const url = `https://github.com/${repo}/pull/41`;
const branch = { kind: ArtifactKind.Branch, id: "feature/display" };
const view = `gh pr view ${url} --json number,url,headRefName`;
const head = JSON.stringify({ number: 41, url, headRefName: branch.id });
const pullApi = `https://api.github.com/repos/${repo}/pulls/41`;
const createdComment = {
  id: 7001,
  html_url: `${url}#discussion_r7001`,
  pull_request_url: pullApi,
};
const createdInline = JSON.stringify(createdComment);
const inlinePost = `gh api --method POST repos/${repo}/pulls/41/comments -f body='The null check is missing.' -f commit_id=abc -f path=a.ts -F line=3`;
const review = (id: number) => ({
  id,
  state: "COMMENTED",
  html_url: `${url}#pullrequestreview-${id}`,
  pull_request_url: pullApi,
});

type Form = {
  name: string;
  command: string;
  result: string;
  tool?: string;
  input?: Record<string, unknown>;
};

function postedForms(): Form[] {
  return [
    {
      name: "gh pr comment",
      command: `gh pr comment 41 --repo ${repo} --body 'The null check is missing.'`,
      result: `${url}#issuecomment-5001`,
    },
    {
      name: "gh pr review",
      command: `gh pr review ${url} --comment --body 'The null check is missing.'`,
      result: `${url}#pullrequestreview-9001`,
    },
    {
      name: "an inline comment POST",
      command: inlinePost,
      result: createdInline,
    },
    {
      name: "a reply POST",
      command: `gh api -X POST repos/${repo}/pulls/41/comments/7001/replies -f body='Still open.'`,
      result: JSON.stringify({
        ...createdComment,
        id: 7002,
        html_url: `${url}#discussion_r7002`,
        in_reply_to_id: 7001,
      }),
    },
    {
      name: "a review POST",
      command: `gh api -X POST repos/${repo}/pulls/41/reviews -f event=COMMENT -f body='Two findings.'`,
      result: JSON.stringify(review(9001)),
    },
    {
      name: "a review PUT",
      command: `gh api -X PUT repos/${repo}/pulls/41/reviews/9001 -f body='Two findings, updated.'`,
      result: JSON.stringify(review(9001)),
    },
    {
      name: "a review submit",
      command: `gh api repos/${repo}/pulls/41/reviews/9001/events -f event=COMMENT`,
      result: JSON.stringify(review(9001)),
    },
    {
      name: "a comment PATCH",
      command: `gh api -X PATCH repos/${repo}/pulls/comments/7001 -f body='Edited.'`,
      result: createdInline,
    },
    {
      name: "the MCP review tool",
      command: "",
      result: JSON.stringify({
        id: 9001,
        state: "COMMENTED",
        pull_request_url: pullApi,
      }),
      tool: "mcp__github__pull_request_review_write",
      input: {
        method: "create",
        event: "COMMENT",
        owner: "example",
        repo: "display",
        pullNumber: 41,
      },
    },
  ];
}

async function reviewPayment(form: Form, stated: boolean) {
  const capture = new Transcript("review", 20, "/synthetic/repo");
  capture.user("Review pull request 41 and post the findings.");
  capture.call(
    "Bash",
    { command: stated ? view : `gh pr diff ${url}` },
    stated ? head : "diff --git a/a.ts b/a.ts"
  );
  capture.call(
    form.tool ?? "Bash",
    form.input ?? { command: form.command },
    form.result
  );
  const rows = await rowsOf(capture);
  return rows.at(-1)?.allocations.map(({ recipient }) => recipient);
}

async function rowsOf(capture: Transcript) {
  const segmentTape = new SegmentTape();
  const graph = await buildFlow(
    readLines(capture.jsonl().trim().split("\n"), { segmentTape }),
    Harness.Claude
  );
  graph.segments = segmentTape.finish();
  return attribute(graph).rows;
}

async function wrapperWrite(posted: string, exit = 0) {
  const item = (payload: Record<string, unknown>) => ({
    type: "response_item",
    payload,
  });
  const source = [
    `const h = await tools.exec_command({cmd: ${JSON.stringify(`gh api repos/${repo}/pulls/41 --jq '.head.sha'`)}});`,
    "if (h.exit_code !== 0) { text(`HEAD_FETCH_FAILED`); exit(); }",
    `const p = await tools.exec_command({cmd: ${JSON.stringify(inlinePost)}});`,
    `text(\`POST_EXIT ${dollar}{p.exit_code}\\n${dollar}{p.output}\`);`,
  ].join("\n");
  const rows = [
    item({
      type: "function_call",
      call_id: "view",
      name: "exec_command",
      arguments: JSON.stringify({ cmd: view }),
    }),
    item({
      type: "function_call_output",
      call_id: "view",
      output: `Process exited with code 0\nOutput:\n${head}`,
    }),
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
        { type: "input_text", text: "Script completed" },
        { type: "input_text", text: `POST_EXIT ${exit}\n${posted}` },
      ],
    }),
  ];
  const tape = new SegmentTape();
  const graph = await buildFlow(
    readLines(
      rows.map((row) => JSON.stringify(row)),
      { harness: Harness.Codex, segmentTape: tape }
    ),
    Harness.Codex
  );
  graph.segments = tape.finish();
  const writes = new TaskWrites(graph);
  const [write] = writes.ledgerWrites(Number.POSITIVE_INFINITY);
  return (
    write &&
    writes.canonical(write.artifact, write.call.line, Number.POSITIVE_INFINITY)
  );
}
