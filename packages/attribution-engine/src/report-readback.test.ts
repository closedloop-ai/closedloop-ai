import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  at,
  seedCacheWrite,
  Transcript,
} from "../test-fixtures/claude-launch.ts";
import { allocationTotals, attribute } from "./attribution.ts";
import { runCorpus } from "./corpus.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { EvidenceHorizon } from "./paid-witnesses.ts";
import { readLines } from "./reader.ts";
import { Remainder } from "./recipient.ts";
import { SegmentTape } from "./segment-tape.ts";

describe("Daveth's eleven aligned examples for report and readback consumption", () => {
  it.each([9123, 9124])(
    "requires the originating shell session for a delayed POST (%s)",
    async (sessionId) => {
      const raw = codexCalls([
        {
          name: "exec_command",
          args: {
            cmd: "gh pr view https://github.com/example/display/pull/41 --json number,url,headRefName",
          },
          result:
            '## local status\n{"number":41,"url":"https://github.com/example/display/pull/41","headRefName":"feature/display"}',
        },
        {
          name: "exec_command",
          args: {
            cmd: [
              "repo=example/display",
              "pr=41",
              'gh api "repos/$repo/pulls/$pr/comments" -X POST -f body=Caption --jq .html_url',
            ].join("\n"),
          },
          result: "Process running with session ID 9123\nOutput:\n",
        },
        {
          name: "write_stdin",
          args: { chars: "", session_id: sessionId },
          result:
            "Process exited with code 0\nOutput:\nhttps://github.com/example/display/pull/41#discussion_r9002",
        },
      ]);
      const settled = await replay(raw, Harness.Codex);
      const prefix = await replay(raw.slice(0, -3), Harness.Codex);
      expect(prefix.rows[0]?.allocations[0]?.recipient).toEqual({
        kind: Remainder.Unknown,
      });
      expect(settled.rows[0]?.allocations[0]?.recipient).toEqual(
        sessionId === 9123
          ? { kind: ArtifactKind.Branch, id: "feature/display" }
          : { kind: Remainder.Unknown }
      );
      expect(allocationTotals(settled.rows)).toEqual(settled.totals);
    }
  );

  it("uses a linked CI run after a pushed write and leaves an unrelated run Other", async () => {
    const { rows, totals } = await replay(ciRuns(true));
    expect(rows[4]?.allocations[0]?.recipient).toEqual({
      kind: ArtifactKind.Branch,
      id: "feature/display",
      repo: "example/display",
    });
    expect(rows[5]?.allocations[0]?.recipient).toEqual({
      kind: Remainder.Other,
    });
    expect(allocationTotals(rows)).toEqual(totals);
  });

  it("leaves a linked CI run after an unpushed commit off the branch", async () => {
    const { rows, totals } = await replay(ciRuns(false));
    expect(
      rows.map(({ allocations }) => allocations[0]?.recipient)
    ).not.toContainEqual(
      expect.objectContaining({ kind: ArtifactKind.Branch })
    );
    expect(rows[3]?.allocations[0]?.recipient).toEqual({
      kind: Remainder.Other,
    });
    expect(allocationTotals(rows)).toEqual(totals);
  });

  it("settles preparatory review calls through a posted reply with an exact head", async () => {
    const capture = new Transcript("review-reply", 20, "/synthetic/repo");
    capture.user(
      "Review https://github.com/example/display/pull/41 and post findings."
    );
    capture.call(
      "Bash",
      {
        command:
          "gh pr view https://github.com/example/display/pull/41 --json number,url,headRefName",
      },
      JSON.stringify({
        number: 41,
        url: "https://github.com/example/display/pull/41",
        headRefName: "feature/display",
      })
    );
    capture.call("Bash", { command: "rg caption src" }, "src/view.ts: caption");
    const reply = capture.begin("Bash", {
      command:
        "gh api -X POST repos/example/display/pulls/41/comments/9001/replies -f body='Update caption'",
    });
    capture.result(
      reply,
      JSON.stringify({
        id: 9002,
        html_url: "https://github.com/example/display/pull/41#discussion_r9002",
      })
    );
    capture.answer("Posted the finding.", "end_turn");
    const { rows, totals } = await replay(capture);
    expect(rows[1]?.allocations).toMatchObject([
      { recipient: { id: "feature/display" }, units: { output: 20 } },
    ]);
    expect(allocationTotals(rows)).toEqual(totals);
  });

  it("follows the copied readback even with an unrelated confirmed issue edit", async () => {
    const capture = new Transcript("document-copy");
    capture.user(
      "Use the plan to update one issue, then fix the unrelated issue."
    );
    capture.call(
      "mcp__closedloop__get-document",
      { slug: "PLN-100" },
      JSON.stringify({ slug: "PLN-100", latestVersion: 1, content: finding })
    );
    writeIssue(capture, "ISS-201", finding);
    writeIssue(capture, "ISS-202", unrelated);
    const { rows, totals } = await replay(capture);
    expect(rows[0]?.allocations).toMatchObject([
      { recipient: { id: "ISS-201" }, units: { output: 20 } },
    ]);
    expect(allocationTotals(rows)).toEqual(totals);
  });

  it.each([
    { material: unrelated, horizon: EvidenceHorizon.CompletedCapture },
    { material: finding, horizon: EvidenceHorizon.PaidClose },
  ])(
    "leaves the readback unnamed when the write differs or is beyond $horizon",
    async ({ material, horizon }) => {
      const capture = new Transcript("readback-fence");
      capture.user("Read the plan and update the issue as needed.");
      capture.call(
        "mcp__closedloop__get-document",
        { slug: "PLN-100" },
        JSON.stringify({ slug: "PLN-100", latestVersion: 1, content: finding })
      );
      writeIssue(capture, "ISS-201", material);
      const { rows } = await replay(capture, Harness.Claude, horizon);
      expect(rows[0]?.allocations).toMatchObject([
        { recipient: { kind: Remainder.Unknown }, units: { output: 20 } },
      ]);
    }
  );

  it("shares an exact readback across both confirmed consuming writes", async () => {
    const capture = new Transcript("shared-readback", 21);
    capture.user("Use the plan material in both issues.");
    capture.call(
      "mcp__closedloop__get-document",
      { slug: "PLN-100" },
      JSON.stringify({ slug: "PLN-100", latestVersion: 1, content: finding })
    );
    writeIssue(capture, "ISS-201", finding);
    writeIssue(capture, "ISS-202", finding);
    const { rows, totals } = await replay(capture);
    expect(rows[0]?.allocations).toMatchObject([
      { recipient: { id: "ISS-201" }, units: { output: 11 } },
      { recipient: { id: "ISS-202" }, units: { output: 10 } },
    ]);
    expect(allocationTotals(rows)).toEqual(totals);
  });

  it.each([
    { state: "MERGED", sameRequest: true, expectSplit: true },
    { state: "OPEN", sameRequest: true, expectSplit: false },
    { state: "MERGED", sameRequest: false, expectSplit: false },
  ])(
    "splits only a confirmed merge check feeding the same status batch ($state, $sameRequest)",
    async ({ state, sameRequest, expectSplit }) => {
      const capture = new Transcript("merge-gate", 21, "/synthetic/repo");
      capture.user("Check the previous work.");
      capture.answer("Ready.", "end_turn");
      capture.user("Check PR 91 and close the issue and plan when it merges.");
      capture.call(
        "Bash",
        { command: "gh pr view 91 --json state,mergedAt,mergeCommit" },
        JSON.stringify({
          state,
          mergedAt: state === "MERGED" ? "2026-01-01T00:00:00Z" : null,
          mergeCommit:
            state === "MERGED"
              ? { oid: "a1234567890abcdef1234567890abcdef12345678" }
              : null,
        })
      );
      for (const [id, status, expectedStatus] of [
        ["ISS-202", "DONE", "IN_REVIEW"],
        ["PLN-203", "EXECUTED", "APPROVED"],
      ] as const) {
        capture.call(
          "mcp__closedloop__update-document",
          { documentId: id, status, expectedStatus },
          JSON.stringify({ slug: id, status, latestVersion: 1 })
        );
      }
      const raw = capture.jsonl().trim().split("\n");
      seedCacheWrite(raw, 1, 6);
      seedCacheWrite(raw, 3, 6);
      if (sameRequest) {
        raw[7] =
          raw[7]?.replace("msg_merge-gate:line:10", "msg_merge-gate:line:7") ??
          "";
      }
      const { rows, totals } = await replay(raw);
      if (expectSplit) {
        expect(rows[1]?.allocations).toMatchObject([
          { recipient: { id: "ISS-202" }, units: { output: 11 } },
          { recipient: { id: "PLN-203" }, units: { output: 10 } },
        ]);
        expect(rows[1]?.rebuildAllocations).toMatchObject([
          { recipient: { id: "ISS-202" }, units: { cache_write_unknown: 3 } },
          { recipient: { id: "PLN-203" }, units: { cache_write_unknown: 3 } },
        ]);
      } else {
        expect(
          rows[1]?.allocations.map(({ recipient }) => recipient)
        ).not.toEqual([
          { kind: "issue", id: "ISS-202" },
          { kind: "document", id: "PLN-203" },
        ]);
      }
      expect(allocationTotals(rows)).toEqual(totals);
    }
  );

  it("pays the worker whose handback was published and gives an unrelated edit and chat sibling no named share", async () => {
    const repo = "/synthetic/repo";
    const checkout = `${repo}/.claude/worktrees/capture-fix`;
    const parent = new Transcript("root-parent", 20, repo);
    parent.user("Review the change and publish any fix we use.");
    const cases = [
      { id: "a1111111111111111", report: finding, expected: "fix/capture" },
      { id: "a2222222222222222", report: unrelated, expected: undefined },
    ];
    for (const { id } of cases) {
      parent.call(
        "Agent",
        { prompt: "Report any proof you find.", run_in_background: true },
        "Agent launched.",
        1,
        {
          agentId: id,
          status: "async_launched",
        }
      );
    }
    parent.answer(unrelated);
    const directory = await mkdtemp(join(tmpdir(), "report-readback-"));
    try {
      const workers = join(directory, "root-parent", "subagents");
      await mkdir(workers, { recursive: true });
      for (const { id } of cases) {
        const child = new Transcript(id, 20, repo);
        child.time = 8;
        child.user("Review the change.");
        child.answer("Review finished.");
        await writeFile(join(workers, `agent-${id}.jsonl`), child.jsonl());
      }
      parent.user("Use the findings in the patch.");
      for (const { id, report } of cases) {
        parent.user(`<agent-message from="${id}">${report}</agent-message>`);
      }
      const filepath = `${checkout}/capture.ts`;
      parent.call(
        "Edit",
        { file_path: filepath, old_string: "old", new_string: finding },
        "Updated."
      );
      parent.call(
        "Edit",
        {
          file_path: `${checkout}/other.ts`,
          old_string: "needs correction",
          new_string:
            "Preserve the control value across the second retry attempt.",
        },
        "Updated."
      );
      parent.call(
        "Bash",
        {
          command: `git -C ${checkout} push origin HEAD:refs/heads/fix/capture`,
        },
        "To github.com:example/repo.git\n   b12e456..c34d789  HEAD -> fix/capture"
      );
      await writeFile(
        join(directory, "root-parent.jsonl"),
        nativeReports(parent.jsonl(), cases)
      );
      for (const { id, expected } of cases) {
        const rows = await Array.fromAsync(
          runCorpus([directory], { session: `agent-${id}` })
        );
        expect(rows.length).toBeGreaterThan(0);
        const destinations = rows.flatMap(
          ({ predicted_destination }) => predicted_destination
        );
        if (expected) {
          expect(destinations).toEqual([expected]);
        } else {
          expect(
            destinations.every(
              (value) =>
                value === Remainder.Other || value === Remainder.Unknown
            )
          ).toBe(true);
        }
      }
    } finally {
      await rm(directory, { recursive: true });
    }
  });

  it.each([
    {
      pull: 91,
      body: "same",
      posted: "posted=1",
      getsCredit: true,
      retryBody: "same",
    },
    {
      pull: 91,
      body: "same",
      posted: "posted=1",
      getsCredit: true,
      retryBody: "different",
    },
    {
      pull: 92,
      body: "same",
      posted: "posted=1",
      getsCredit: false,
      retryBody: "same",
    },
    {
      pull: 91,
      body: "different",
      posted: "posted=1",
      getsCredit: false,
      retryBody: "same",
    },
    {
      pull: 91,
      body: "same",
      posted: "failed=1",
      getsCredit: false,
      retryBody: "same",
    },
  ])(
    "requires the exact branch comment receipt and readback ($pull, $body, $posted)",
    async ({ pull, body, posted, getsCredit, retryBody }) => {
      const worker = "aaaaaaaa-0000-4000-8000-000000000057";
      const here = "/synthetic/repo";
      const file = "renderer/capture.ts";
      const postCommand = (text: string) =>
        [
          "post_comment() {",
          "  gh api -X POST repos/example/repo/pulls/91/comments --input -",
          "}",
          `post_comment ${file} 46 '${text}'`,
        ].join("\n");
      const raw = codexCalls([
        {
          name: "exec_command",
          args: {
            cmd: "gh pr view https://github.com/example/repo/pull/91 --json number,url,headRefName",
            workdir: here,
          },
          result: JSON.stringify({
            number: 91,
            url: "https://github.com/example/repo/pull/91",
            headRefName: "fix/capture",
          }),
        },
        {
          name: "spawn_agent",
          args: { message: "Review the capture code." },
          result: JSON.stringify({ agent_id: worker }),
        },
        {
          name: "wait_agent",
          args: { targets: [worker] },
          result: JSON.stringify({
            status: { [worker]: { completed: finding } },
            timed_out: false,
          }),
        },
        {
          name: "exec_command",
          args: {
            cmd: postCommand(retryBody === "same" ? finding : unrelated),
            workdir: here,
          },
          result: "Process exited with code 1\nOutput:\nfailed=1",
        },
        {
          name: "exec_command",
          args: { cmd: postCommand(finding), workdir: here },
          result: posted,
        },
        {
          name: "exec_command",
          args: {
            cmd: `gh api repos/example/repo/pulls/${pull}/comments`,
            workdir: here,
          },
          result: JSON.stringify([
            {
              id: 47,
              path: file,
              line: 46,
              body: body === "same" ? finding : unrelated,
            },
          ]),
        },
      ]);
      const { rows, totals } = await replay(raw, Harness.Codex);
      const wait = rows[2]?.allocations;
      if (getsCredit) {
        expect(wait).toMatchObject([
          { recipient: { id: "fix/capture" }, units: { output: 20 } },
        ]);
        expect(rows[5]?.allocations).toMatchObject([
          { recipient: { id: "fix/capture" }, units: { output: 20 } },
        ]);
      } else {
        expect(
          wait?.every(
            ({ recipient }) =>
              !("id" in recipient) || recipient.id !== "fix/capture"
          )
        ).toBe(true);
      }
      const retry = rows[3]?.allocations;
      expect(
        retry?.some(
          ({ recipient }) => "id" in recipient && recipient.id === "fix/capture"
        )
      ).toBe(getsCredit && retryBody === "same");
      expect(allocationTotals(rows)).toEqual(totals);
    }
  );
});

const finding =
  "Persist the capture receipt only after the renderer has finished restoring the previous selection.";
const unrelated =
  "Render the import preview after the saved filter list is rebuilt and the details pane closes.";

function writeIssue(capture: Transcript, slug: string, content: string) {
  capture.call(
    "mcp__closedloop__update-document",
    { documentId: slug, content },
    JSON.stringify({
      slug,
      content,
      latestVersion: 2,
      operationReceipt: { operationId: `clop_${slug}`, outcome: "committed" },
    })
  );
}

function nativeReports(
  jsonl: string,
  reports: readonly { id: string; report: string }[]
): string {
  return jsonl
    .trim()
    .split("\n")
    .map((line) => {
      const worker = reports.find(({ id }) =>
        line.includes(`<agent-message from=\\"${id}\\"`)
      );
      if (!worker) {
        return line;
      }
      const origin = {
        kind: "peer",
        from: worker.id,
        senderTaskId: worker.id,
        handback: true,
        handbackReportText: worker.report,
      };
      return line.replace(
        '{"type":"user",',
        `{"isMeta":true,"origin":${JSON.stringify(origin)},"type":"user",`
      );
    })
    .join("\n");
}

type SyntheticCall = {
  name: string;
  args: Record<string, unknown>;
  result: string;
};

function codexCalls(calls: readonly SyntheticCall[]): string[] {
  const raw: { type: string; payload: Record<string, unknown> }[] = [
    {
      type: "session_meta",
      payload: { id: "codex-comment", cwd: "/synthetic/repo" },
    },
    {
      type: "response_item",
      payload: {
        type: "message",
        role: "user",
        content: [
          { type: "input_text", text: "Review and post the findings." },
        ],
      },
    },
  ];
  for (const [index, { name, args, result }] of calls.entries()) {
    const callId = `call_${index}`;
    raw.push(
      {
        type: "response_item",
        payload: {
          type: "function_call",
          name,
          call_id: callId,
          arguments: JSON.stringify(args),
        },
      },
      {
        type: "response_item",
        payload: {
          type: "function_call_output",
          call_id: callId,
          output: result,
        },
      },
      {
        type: "event_msg",
        payload: {
          type: "token_count",
          info: { last_token_usage: { output_tokens: 20 } },
        },
      }
    );
  }
  return raw.map((row, index) =>
    JSON.stringify({ ...row, timestamp: at(index + 1) })
  );
}

async function replay(
  input: Transcript | string[],
  harness: Harness = Harness.Claude,
  witnessHorizon: EvidenceHorizon = EvidenceHorizon.CompletedCapture
) {
  const tape = new SegmentTape();
  const lines = Array.isArray(input) ? input : input.jsonl().trim().split("\n");
  const graph = await buildFlow(
    readLines(lines, { harness, segmentTape: tape }),
    harness
  );
  graph.segments = tape.finish();
  return attribute(graph, { witnessHorizon });
}

function ciRuns(pushed: boolean): Transcript {
  const capture = new Transcript("ci-runs", 20, "/synthetic/repo");
  capture.user("Implement the display change and check the results.");
  capture.call(
    "Bash",
    { command: "git commit -m Display" },
    "[feature/display bbbbbbbbbb] Display"
  );
  if (pushed) {
    capture.call(
      "Bash",
      { command: "git push origin feature/display" },
      "To https://github.com/example/display.git\n   aaaaaaaaaa..bbbbbbbbbb  feature/display -> feature/display"
    );
  }
  capture.call(
    "Bash",
    {
      command:
        "gh pr view https://github.com/example/display/pull/41 --json number,url,headRefName",
    },
    '{"number":41,"url":"https://github.com/example/display/pull/41","headRefName":"feature/display"}'
  );
  capture.call(
    "Bash",
    {
      command: "gh pr checks https://github.com/example/display/pull/41",
    },
    "tests\tpass\thttps://github.com/example/display/actions/runs/101/job/201"
  );
  capture.call("Bash", { command: "gh run watch 101" }, "Completed.");
  capture.call("Bash", { command: "gh run watch 102" }, "Completed.");
  capture.answer("The checks finished.", "end_turn");
  return capture;
}
