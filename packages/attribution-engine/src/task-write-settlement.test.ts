import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { seedCacheWrite, Transcript } from "../test-fixtures/claude-launch.ts";
import { allocationTotals, attribute } from "./attribution.ts";
import { runCorpus } from "./corpus.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { EvidenceHorizon } from "./paid-witnesses.ts";
import { readLines } from "./reader.ts";
import { Reason, Remainder } from "./recipient.ts";
import { SegmentKind } from "./segment-events.ts";
import { SegmentTape } from "./segment-tape.ts";
import { decode, object } from "./transcript-fields.ts";

describe("task settlement (Daveth's eleven examples)", () => {
  it("closes shell research in chat and leaves a cut-off continuation unknown", async () => {
    const capture = new Transcript("research-chat", 20, cwd);
    capture.user("Investigate ISS-620 and report what you find.");
    capture.call("Bash", { command: "rg caption src" }, "src/view.ts: caption");
    capture.answer("The caption is already present.", "end_turn");
    capture.user("Investigate ISS-621.");
    capture.call("Bash", { command: "rg colour src" }, "src/view.ts: colour");
    const graph = await rawGraph(
      [...capture.jsonl().trim().split("\n"), '{"type":'],
      Harness.Claude
    );
    const settled = attribute(graph);
    expect(
      settled.rows.map(({ allocations }) => allocations[0]?.recipient)
    ).toEqual([
      { kind: Remainder.Other },
      { kind: Remainder.Other },
      { kind: Remainder.Unknown },
    ]);
    expect(allocationTotals(settled.rows)).toEqual(settled.totals);
  });

  it.each([
    { directory: cwd, exitCode: 0, paid: true },
    { directory: "/synthetic/foreign", exitCode: 0, paid: false },
    { directory: cwd, exitCode: 1, paid: false },
  ])(
    "binds native shell prep to a successful wrapped commit and its push ($directory, $exitCode)",
    async ({ directory, exitCode, paid }) => {
      const graph = await rawGraph(
        wrapperCommit(directory, exitCode, true),
        Harness.Codex
      );
      const settled = attribute(graph);
      const prefix = await rawGraph(
        wrapperCommit(directory, exitCode, true).slice(0, 5),
        Harness.Codex
      );
      expect(attribute(prefix).rows[0]?.allocations[0]?.recipient).toEqual({
        kind: Remainder.Unknown,
      });
      expect(settled.rows[0]?.allocations[0]?.recipient).toEqual(
        paid ? pushedBranch : { kind: Remainder.Other }
      );
      expect(attribute(graph)).toEqual(settled);
      expect(allocationTotals(settled.rows)).toEqual(settled.totals);
    }
  );

  it("leaves native shell prep Other when a successful wrapped commit is never pushed", async () => {
    const settled = attribute(
      await rawGraph(wrapperCommit(cwd, 0, false), Harness.Codex)
    );
    expect(settled.rows[0]?.allocations[0]?.recipient).toEqual({
      kind: Remainder.Other,
    });
    expect(allocationTotals(settled.rows)).toEqual(settled.totals);
  });

  it("keeps the first closed chat-only task Other when commit it follows", async () => {
    const settled = attribute(
      await rawGraph(closedBeforeCommit(false), Harness.Claude)
    );
    expect(settled.rows[0]?.allocations[0]?.recipient).toEqual({
      kind: Remainder.Other,
    });
    expect(settled.rows[2]?.allocations[0]?.recipient).toEqual({
      kind: Remainder.Other,
    });
  });

  it("keeps the first closed chat-only task Other when a pushed commit follows", async () => {
    const settled = attribute(
      await rawGraph(closedBeforeCommit(true), Harness.Claude)
    );
    expect(settled.rows[0]?.allocations[0]?.recipient).toEqual({
      kind: Remainder.Other,
    });
    expect(settled.rows[2]?.allocations[0]?.recipient).toEqual(pushedBranch);
  });

  it("backfills commissioned work from a quiet commit's changed HEAD, its push and handback", async () => {
    const capture = branchCapture();
    capture.call(
      "Bash",
      { command: `cd ${cwd} && git stash list; git check-ignore -q notes.md` },
      "stash@{0} saved"
    );
    quietCommit(capture);
    pushCaption(capture);
    capture.answer("Done. Commits on `feature/caption`: `bbbbbbbbbb`.");
    capture.user("Switch tasks. Assess PRD-900.");
    capture.call(
      "Read",
      { file_path: "/synthetic/another/config.ts" },
      "contents"
    );

    const graph = await rawGraph(mixedCommission(capture), Harness.Claude);
    const settled = attribute(graph);
    const past = attribute(graph, {
      witnessHorizon: EvidenceHorizon.PaidClose,
    });
    expect(
      settled.rows
        .slice(0, 4)
        .map(({ allocations }) => allocations.map(({ recipient }) => recipient))
    ).toEqual(Array.from({ length: 4 }, () => [pushedBranch]));
    expect(past.rows[1]?.allocations).toMatchObject([
      { recipient: { kind: Remainder.Unknown } },
    ]);
    expect(settled.rows.at(-1)?.allocations).not.toContainEqual(
      expect.objectContaining({ recipient: pushedBranch })
    );
    expect(allocationTotals(settled.rows)).toEqual(settled.totals);
  });

  it("pays rebuilt context only once the commissioned commit's push is proved", async () => {
    const capture = branchCapture();
    quietCommit(capture);
    pushCaption(capture);
    capture.answer(
      "Done. Commits on `feature/caption`: `bbbbbbbbbb`.",
      "end_turn"
    );
    const raw = mixedCommission(capture);
    seedCacheWrite(raw, 1, 6);
    seedCacheWrite(raw, 3, 6);
    const graph = await rawGraph(raw, Harness.Claude);
    const settled = attribute(graph);
    const past = attribute(graph, {
      witnessHorizon: EvidenceHorizon.PaidClose,
    });
    expect(settled.rows[1]?.rebuildAllocations).toMatchObject([
      {
        recipient: pushedBranch,
        units: { cache_write_unknown: 6 },
      },
    ]);
    expect(past.rows[1]?.rebuildAllocations).toMatchObject([
      {
        recipient: { kind: Remainder.Unknown },
        units: { cache_write_unknown: 6 },
      },
    ]);
    expect(allocationTotals(settled.rows)).toEqual(settled.totals);
  });

  it.each([
    { directory: cwd, reported: branch, bound: true },
    { directory: "/synthetic/other-work", reported: branch, bound: false },
    { directory: cwd, reported: "feature/sidebar", bound: false },
  ])(
    "records a native Git receipt only in the commissioned directory and branch, paying nothing without a push ($directory, $reported)",
    async ({ directory, reported, bound }) => {
      const capture = branchCapture();
      capture.call(
        "Bash",
        { command: `git -C ${directory} commit -m Caption` },
        `[${reported} bbbbbbbbbb] Caption`
      );
      const graph = await rawGraph(
        capture.jsonl().trim().split("\n"),
        Harness.Claude
      );
      expect(
        graph.segments
          ?.filter(({ kind }) => kind === SegmentKind.BranchCommit)
          .map(({ targets }) => targets)
      ).toEqual(bound ? [[branch]] : []);
      expect(attribute(graph).rows[1]?.allocations).toMatchObject([
        { recipient: { kind: Remainder.Unknown } },
      ]);
    }
  );

  it("does not settle a superseded assignment from its delayed commit result", async () => {
    const capture = branchCapture();
    const call = capture.begin("Bash", {
      command: "git -C /synthetic/caption-work commit -m Caption",
    });
    capture.user("Switch tasks. Assess PRD-900.");
    capture.call(
      "Read",
      { file_path: "/synthetic/another/config.ts" },
      "contents"
    );
    capture.result(call, "[feature/caption bbbbbbbbbb] Caption");
    const graph = await rawGraph(
      capture.jsonl().trim().split("\n"),
      Harness.Claude
    );
    expect(attribute(graph).rows[1]?.allocations).toMatchObject([
      { recipient: { kind: Remainder.Unknown } },
    ]);
  });

  it.each([
    {
      head: "aaaaaaaaaa",
      stdout: "",
      sha: "aaaaaaaaaa",
      mode: "unchanged HEAD",
    },
    {
      head: "bbbbbbbbbb",
      stdout: "fatal: failed to write commit\n",
      sha: "bbbbbbbbbb",
      mode: "failed commit",
    },
    {
      head: "bbbbbbbbbb",
      stdout:
        "bash: line 1: cd: /synthetic/caption-work: No such file or directory\n",
      sha: "bbbbbbbbbb",
      mode: "failed worktree change",
    },
    {
      head: "bbbbbbbbbb",
      stdout: "",
      sha: "cccccccccc",
      mode: "mismatched SHA",
    },
  ])("preserves Unknown after a $mode", async ({ head, stdout, sha }) => {
    const capture = branchCapture();
    const result = `${stdout}${head} Caption`;
    quietCommit(capture, result);
    capture.answer(`Done. Commits on \`feature/caption\`: \`${sha}\`.`);
    const graph = await rawGraph(
      capture.jsonl().trim().split("\n"),
      Harness.Claude
    );
    expect(attribute(graph).rows[1]?.allocations).toMatchObject([
      { recipient: { kind: Remainder.Unknown } },
    ]);
  });

  it("backfills plan-only work to the wrapped versioned create, across the earlier source read", async () => {
    const graph = await rawGraph(
      [
        codex("event_msg", {
          type: "user_message",
          message:
            "Work on ISS-620 in plan-only mode. Create an implementation plan.",
        }),
        codex("response_item", {
          type: "function_call",
          name: "mcp__closedloop__get_document",
          call_id: "source",
          arguments: '{"slug":"ISS-620"}',
        }),
        codex("response_item", {
          type: "function_call_output",
          call_id: "source",
          output: '{"slug":"ISS-620"}',
        }),
        usage(12),
        codex("response_item", {
          type: "custom_tool_call",
          name: "exec",
          call_id: "publish",
          input:
            'const created = await tools.mcp__closedloop__create_document({title:"Caption"}); text(JSON.stringify({created}));',
        }),
        codex("response_item", {
          type: "custom_tool_call_output",
          call_id: "publish",
          output: [
            {
              type: "text",
              text: JSON.stringify({
                created: {
                  structuredContent: {
                    slug: "PLN-802",
                    id: "plan-native-id",
                    latestVersion: 1,
                    status: "DRAFT",
                  },
                },
              }),
            },
          ],
        }),
        usage(24),
        codex("response_item", {
          type: "function_call",
          name: "mcp__closedloop__get_document",
          call_id: "readback",
          arguments: '{"slug":"PLN-802"}',
        }),
        codex("response_item", {
          type: "function_call_output",
          call_id: "readback",
          output: '{"slug":"PLN-802","latestVersion":1}',
        }),
        usage(36),
        codex("event_msg", {
          type: "user_message",
          message: "Switch tasks. Assess PRD-900.",
        }),
        codex("response_item", {
          type: "message",
          role: "assistant",
          content: [{ type: "output_text", text: "Reviewed it." }],
        }),
        usage(48),
      ].map((row) => JSON.stringify(row)),
      Harness.Codex
    );
    const result = attribute(graph);
    expect(result.rows[0]?.allocations).toMatchObject([
      { recipient: { kind: ArtifactKind.Document, id: "PLN-802" } },
    ]);
    expect(result.rows[2]?.allocations).toMatchObject([
      { recipient: { kind: ArtifactKind.Document, id: "PLN-802" } },
    ]);
    expect(result.rows.at(-1)?.allocations).not.toContainEqual(
      expect.objectContaining({
        recipient: { kind: ArtifactKind.Document, id: "PLN-802" },
      })
    );
    expect(allocationTotals(result.rows)).toEqual(result.totals);
  });

  it.each([
    { verified: true, expected: "feature/caption" },
    { verified: false, expected: Remainder.Unknown },
  ])(
    "uses a worker's local receipt and push when the parent has no output ($verified)",
    async ({ verified, expected }) => {
      const root = await mkdtemp(join(tmpdir(), "attribution-worker-commit-"));
      try {
        const childId = "aaaaaaaa-0000-4000-8000-000000000051";
        const parent = new Transcript("parent");
        const child = branchCapture(childId, 5);
        parent.user("Implement ISS-620.");
        parent.call(
          "Agent",
          { prompt: "Implement ISS-620." },
          JSON.stringify({ agentId: childId }),
          12
        );
        parent.user("Review a different document.");
        parent.begin("mcp__closedloop__update-document", {
          slug: "PRD-900",
          content: "Caption notes.",
        });
        child.answer("Preparing the change.");
        quietCommit(
          child,
          verified ? "bbbbbbbbbb Caption" : "aaaaaaaaaa Initial"
        );
        pushCaption(child, verified);
        child.answer("Done. Commits on `feature/caption`: `bbbbbbbbbb`.");
        await Promise.all([
          writeFile(join(root, "parent.jsonl"), parent.jsonl()),
          writeFile(
            join(root, `${childId}.jsonl`),
            `${mixedCommission(child).join("\n")}\n`
          ),
        ]);
        const reasons: Reason[] = [];
        const rows = await Array.fromAsync(
          runCorpus([root], {
            session: childId,
            onIncomingLaunch: ({ decisions }) =>
              reasons.push(...decisions.map(({ reason }) => reason)),
          })
        );
        expect(reasons).toEqual([
          verified ? Reason.PeerWork : Reason.MissingLaunch,
        ]);
        expect(rows[2]?.predicted_destination).toEqual([expected]);
      } finally {
        await rm(root, { recursive: true });
      }
    }
  );

  it("keeps source work unassigned when a plan-only episode creates two plans", async () => {
    const capture = new Transcript("two-plans", 20, "/synthetic/repo");
    capture.user(
      "Work on ISS-620 in plan-only mode. Create an implementation plan."
    );
    capture.call(
      "Read",
      { file_path: "/synthetic/repo/caption.ts" },
      "contents"
    );
    capture.create("PLN-810", "Caption work for one page.");
    capture.create("PLN-811", "Caption work for another page.");
    const graph = await rawGraph(
      capture.jsonl().trim().split("\n"),
      Harness.Claude
    );
    expect(attribute(graph).rows[0]?.allocations).toMatchObject([
      { recipient: { kind: Remainder.Unknown } },
    ]);
  });
});

const branch = "feature/caption";
const cwd = "/synthetic/caption-work";
const pushedBranch = {
  kind: ArtifactKind.Branch,
  id: branch,
  repo: "example/display",
};

function branchCapture(id = "commissioned", start = 1): Transcript {
  const capture = new Transcript(id, 20, "/synthetic/launcher");
  capture.time = start;
  capture.user(`Implement ISS-620. Work only in ${cwd} (branch ${branch}).`);
  capture.call(
    "Bash",
    {
      command: `cd ${cwd} && git -c core.hooksPath=/dev/null commit -q -m Setup; git log -1 --oneline`,
    },
    "cp: notes.md: No such file or directory\naaaaaaaaaa Initial"
  );
  capture.call("Read", { file_path: `${cwd}/caption.ts` }, "contents");
  return capture;
}

function quietCommit(capture: Transcript, stdout = "bbbbbbbbbb Caption"): void {
  capture.call(
    "Bash",
    {
      command: `cd ${cwd} && git add caption.ts && git commit -q -F - <<'MSG' 2>&1 | tail -5; git log -1 --oneline\nCaption\nMSG`,
    },
    stdout,
    1,
    { stdout, stderr: "", interrupted: false }
  );
}

function closedBeforeCommit(pushed: boolean): string[] {
  const capture = new Transcript("closed-before-commit", 20, cwd);
  capture.user("Review ISS-620 and summarize the findings in chat.");
  capture.call("Bash", { command: "rg caption src" }, "src/view.ts: caption");
  capture.answer("The caption comes from the view.", "end_turn");
  capture.user("Commit it.");
  capture.call(
    "Bash",
    { command: "git commit -m Caption" },
    "[feature/caption bbbbbbbbbb] Caption"
  );
  if (pushed) {
    pushCaption(capture);
  }
  capture.answer("Committed.", "end_turn");
  return capture.jsonl().trim().split("\n");
}

function pushCaption(capture: Transcript, moved = true): void {
  capture.call(
    "Bash",
    { command: `cd ${cwd} && git push origin ${branch}` },
    moved
      ? `To https://github.com/example/display.git\n   aaaaaaaaaa..bbbbbbbbbb  ${branch} -> ${branch}`
      : "Everything up-to-date"
  );
}

async function rawGraph(lines: string[], harness: Harness) {
  const segmentTape = new SegmentTape();
  const graph = await buildFlow(
    readLines(lines, { harness, segmentTape }),
    harness
  );
  graph.segments = segmentTape.finish();
  return graph;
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

function mixedCommission(capture: Transcript): string[] {
  const rows = capture.jsonl().trim().split("\n");
  const first = object(decode(rows[0] ?? ""));
  rows[0] = JSON.stringify({
    ...first,
    isSidechain: true,
    message: {
      content: [
        { type: "tool_result", tool_use_id: "parent", content: "ready" },
        { type: "text", text: object(first.message).content },
      ],
    },
  });

  return rows;
}

function wrapperCommit(
  directory: string,
  exitCode: number,
  pushed: boolean
): string[] {
  return [
    codex("session_meta", { id: "wrap-commit", cwd }),
    codex("response_item", {
      type: "message",
      role: "user",
      content: [
        { type: "input_text", text: "Update the caption in this worktree." },
      ],
    }),
    codex("response_item", {
      type: "function_call",
      name: "exec_command",
      call_id: "fetch",
      arguments: JSON.stringify({ cmd: "git fetch origin", workdir: cwd }),
    }),
    codex("response_item", {
      type: "function_call_output",
      call_id: "fetch",
      output: "From https://github.com/example/display",
    }),
    usage(12),
    codex("response_item", {
      type: "custom_tool_call",
      name: "exec",
      call_id: "commit",
      input: `const result = await tools.exec_command(${JSON.stringify({
        cmd: "git add caption.ts && git commit -m Caption",
        workdir: directory,
      })}); text(JSON.stringify(result));`,
    }),
    codex("response_item", {
      type: "custom_tool_call_output",
      call_id: "commit",
      output: JSON.stringify({
        exit_code: exitCode,
        output: "[feature/caption bbbbbbbbbb] Caption",
      }),
    }),
    usage(24),
    ...(pushed ? wrapperPush(directory, exitCode) : []),
    codex("response_item", {
      type: "message",
      role: "assistant",
      phase: "final_answer",
      content: [{ type: "output_text", text: "The caption work is complete." }],
    }),
    usage(36),
  ].map((row, index) =>
    JSON.stringify({
      ...row,
      timestamp: `2026-01-01T00:00:${String(index).padStart(2, "0")}Z`,
    })
  );
}

function wrapperPush(directory: string, exitCode: number) {
  return [
    codex("response_item", {
      type: "function_call",
      name: "exec_command",
      call_id: "push",
      arguments: JSON.stringify({
        cmd: `git push origin ${branch}`,
        workdir: directory,
      }),
    }),
    codex("response_item", {
      type: "function_call_output",
      call_id: "push",
      output:
        exitCode === 0
          ? `To https://github.com/example/display.git\n   aaaaaaaaaa..bbbbbbbbbb  ${branch} -> ${branch}`
          : "Everything up-to-date",
    }),
    usage(30),
  ];
}
