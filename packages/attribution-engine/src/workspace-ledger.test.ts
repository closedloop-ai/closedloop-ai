import { describe, expect, it, vi } from "vitest";
import { at, Transcript } from "../test-fixtures/claude-launch.ts";
import { attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { type Node, NodeKind } from "./graph-model.ts";
import { graphSchema } from "./graph-wire.ts";
import { LedgerScope } from "./ledger-scope.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { Reason, Remainder } from "./recipient.ts";
import { SegmentTape } from "./segment-tape.ts";
import { TaskWrites } from "./task-writes.ts";
import { WorkspaceLedger } from "./workspace-ledger.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.Graph;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

describe("workspace write ledger", () => {
  it("pays an earlier prompt task in the same worktree to the later push", async () => {
    const capture = research(cwd);
    publish(capture, [branch]);
    const rows = attribute(await graphOf(lines(capture))).rows;
    expect(rows[0]?.allocations).toMatchObject([
      {
        recipient: { kind: ArtifactKind.Branch, id: branch, repo },
        reason: Reason.WorkspaceWrite,
      },
    ]);
    expect(rows[2]?.allocations).toMatchObject([
      { reason: Reason.ConfirmedEffect },
    ]);
  });

  it("pays nothing new when the worktree published two branches", async () => {
    const capture = research(cwd);
    publish(capture, [branch, "feature/other"]);
    const rows = attribute(await graphOf(lines(capture))).rows;
    expect(rows[0]?.allocations).toMatchObject([
      { recipient: { kind: Remainder.Other }, reason: Reason.NoArtifact },
    ]);
  });

  it("leaves a request in an unrelated directory unchanged", async () => {
    const capture = research("/synthetic/unrelated");
    publish(capture, [branch]);
    const rows = attribute(await graphOf(lines(capture))).rows;
    expect(rows[0]?.allocations).toMatchObject([
      { recipient: { kind: Remainder.Other }, reason: Reason.NoArtifact },
    ]);
  });

  it.each([
    { scope: LedgerScope.Process, paid: false },
    { scope: LedgerScope.Graph, paid: true },
    { scope: LedgerScope.Off, paid: false },
  ])(
    "crosses into a resumed process only in graph scope ($scope)",
    async ({ scope, paid }) => {
      const capture = research(cwd);
      const opened = lines(capture).length;
      publish(capture, [branch]);
      const all = lines(capture);
      const resumed = [
        ...all.slice(0, opened),
        JSON.stringify({
          type: "session_start",
          sessionId: "workspace",
          timestamp: at(capture.time),
        }),
        ...all.slice(opened),
      ];
      const graph = await graphOf(resumed);
      const index = new TaskWrites(graph);
      const read = graph.nodes.find(({ tool }) => tool === "Bash");
      const push = graph.nodes.findLast(({ tool }) => tool === "Bash");
      expect(read && push).toBeTruthy();
      const task = index.ownership.at(read?.line ?? 0);
      expect(index.ownership.at(push?.line ?? 0).process).not.toBe(
        task.process
      );
      const decision = new WorkspaceLedger(graph, index, scope).pay({
        line: read?.line ?? 0,
        close: Number.POSITIVE_INFINITY,
        task,
        node: read,
      });
      expect(decision).toEqual(
        paid
          ? [
              {
                basis: "trace",
                reason: Reason.WorkspaceWrite,
                recipient: { kind: ArtifactKind.Branch, id: branch, repo },
                weight: 1,
              },
            ]
          : undefined
      );
    }
  );

  it.each([
    { scope: LedgerScope.Graph, paid: true },
    { scope: LedgerScope.GraphArtifact, paid: false },
  ])(
    "lets a call's own document outrank its worktree ($scope)",
    async ({ scope, paid }) => {
      const capture = new Transcript("workspace", 20, cwd);
      capture.user("Check the plan and report back.");
      capture.call(
        "mcp__closedloop__get-document",
        { slug: "PLN-20" },
        JSON.stringify({ slug: "PLN-20", status: "DRAFT" })
      );
      capture.answer("The plan is still a draft.", "end_turn");
      publish(capture, [branch]);
      const graph = await graphOf(lines(capture));
      const index = new TaskWrites(graph);
      const lookup = graph.nodes.find(
        ({ tool }) => tool === "mcp__closedloop__get-document"
      );
      const answer = graph.nodes.find(({ kind }) => kind === NodeKind.Answer);
      expect(lookup?.target).toEqual({
        kind: ArtifactKind.Document,
        id: "PLN-20",
      });
      const ledger = new WorkspaceLedger(graph, index, scope);
      for (const node of [lookup, answer]) {
        const line = node?.line ?? 0;
        const decision = ledger.pay({
          line,
          close: Number.POSITIVE_INFINITY,
          task: index.ownership.at(line),
          node,
        });
        expect(decision?.map(({ recipient }) => recipient)).toEqual(
          paid ? [{ kind: ArtifactKind.Branch, id: branch, repo }] : undefined
        );
      }
    }
  );

  it.each([
    { scope: LedgerScope.GraphArtifact, called: false, chat: false },
    { scope: LedgerScope.GraphTask, called: true, chat: true },
  ])(
    "gives a task-opening prompt its task's workspace ($scope)",
    async ({ scope, called, chat }) => {
      const capture = research(cwd);
      capture.user("Summarize the caption finding in one line.");
      capture.answer("The caption width is fixed.", "end_turn");
      publish(capture, [branch]);
      const graph = await graphOf(lines(capture));
      const index = new TaskWrites(graph);
      const [opening, summary] = graph.nodes.filter(
        ({ kind }) => kind === NodeKind.Prompt
      );
      const ledger = new WorkspaceLedger(graph, index, scope);
      const paid = [opening, summary].map((node) => {
        const line = node?.line ?? 0;
        return ledger
          .pay({
            line,
            close: Number.POSITIVE_INFINITY,
            task: index.ownership.at(line),
            node,
            cwd: node === opening ? "/synthetic/unrelated" : node?.cwd,
          })
          ?.map(({ recipient }) => recipient);
      });
      const named = [{ kind: ArtifactKind.Branch, id: branch, repo }];
      expect(paid).toEqual([
        called ? named : undefined,
        chat ? named : undefined,
      ]);
    }
  );

  it.each([
    { scope: LedgerScope.GraphTask, after: true },
    { scope: LedgerScope.Ruling, after: false },
  ])(
    "pays work after the worktree's last write only before the ruling ($scope)",
    async ({ scope, after }) => {
      const capture = research(cwd);
      publish(capture, [branch]);
      capture.user("Check the checks on the published branch.");
      capture.call(
        "Bash",
        { command: "gh run list --limit 1", workdir: cwd },
        "completed success"
      );
      const graph = await graphOf(lines(capture));
      const index = new TaskWrites(graph);
      const ledger = new WorkspaceLedger(graph, index, scope);
      const [before, , later] = graph.nodes.filter(
        ({ tool, kind }) => kind === NodeKind.Call && tool === "Bash"
      );
      const named = [{ kind: ArtifactKind.Branch, id: branch, repo }];
      expect(
        [before, later].map((node) => paidTo(ledger, index, node))
      ).toEqual([named, after ? named : undefined]);
    }
  );

  it("falls back under the ruling when the worktree published two branches", async () => {
    const capture = research(cwd);
    publish(capture, [branch, "feature/other"]);
    const graph = await graphOf(lines(capture));
    const index = new TaskWrites(graph);
    const read = graph.nodes.find(({ tool }) => tool === "Bash");
    expect(
      paidTo(new WorkspaceLedger(graph, index, LedgerScope.Ruling), index, read)
    ).toBeUndefined();
  });

  it.each([
    { scope: LedgerScope.Ruling, expected: "branch" },
    { scope: LedgerScope.RulingStrict, expected: undefined },
    { scope: LedgerScope.RulingIdentity, expected: "branch" },
  ])(
    "reads the worktree join strictly or by identity ($scope)",
    async ({ scope, expected }) => {
      const capture = research(cwd);
      capture.user("Write the plan, then publish the branch.");
      capture.create("PLN-21", "# Plan");
      publish(capture, [branch]);
      const graph = await graphOf(lines(capture));
      const index = new TaskWrites(graph);
      const ledger = new WorkspaceLedger(graph, index, scope);
      const read = graph.nodes.find(({ tool }) => tool === "Bash");
      expect(
        index
          .ledgerWrites(Number.POSITIVE_INFINITY)
          .map(({ artifact }) => artifact.id)
      ).toContain("PLN-21");
      expect(paidTo(ledger, index, read)).toEqual(
        expected ? [{ kind: ArtifactKind.Branch, id: branch, repo }] : undefined
      );
    }
  );

  it.each([
    { scope: LedgerScope.Ruling, slug: "PLN-21", paid: undefined },
    { scope: LedgerScope.RulingIdentity, slug: "PLN-21", paid: "PLN-21" },
    { scope: LedgerScope.RulingIdentity, slug: "PLN-99", paid: undefined },
  ])(
    "pays a call's own written document before its worktree ($scope, $slug)",
    async ({ scope, slug, paid }) => {
      const capture = new Transcript("workspace", 20, cwd);
      capture.user("Write the plan.");
      capture.create("PLN-21", "# Plan");
      capture.answer("Drafted.", "end_turn");
      capture.user("Check the plan, then publish.");
      capture.call(
        "mcp__closedloop__get-document",
        { slug },
        JSON.stringify({ slug, status: "DRAFT" })
      );
      publish(capture, [branch]);
      const graph = await graphOf(lines(capture));
      const index = new TaskWrites(graph);
      const lookup = graph.nodes.find(
        ({ tool }) => tool === "mcp__closedloop__get-document"
      );
      expect(
        paidTo(new WorkspaceLedger(graph, index, scope), index, lookup)
      ).toEqual(paid ? [{ kind: ArtifactKind.Document, id: paid }] : undefined);
    }
  );

  it.each([
    { directories: [elsewhere], workdir: elsewhere },
    { directories: [elsewhere, cwd], workdir: null },
    { directories: [undefined], workdir: cwd },
  ])(
    "carries a wrapped exec's literal workdir $workdir through the wire",
    async ({ directories, workdir }) => {
      const dispatches = directories
        .map(
          (directory) =>
            `await tools.exec_command({cmd:"rg caption src"${directory ? `,workdir:${JSON.stringify(directory)}` : ""}});`
        )
        .join("");
      const graph = await graphOf(
        [
          { type: "session_meta", payload: { id: "wrapped", cwd } },
          { type: "turn_context", payload: { cwd } },
          {
            type: "response_item",
            payload: {
              type: "custom_tool_call",
              call_id: "read",
              name: "exec",
              input: `${dispatches}text("done");`,
            },
          },
        ].map((row) => JSON.stringify(row)),
        Harness.Codex
      );
      const node = graph.nodes.find(({ tool }) => tool === "exec");
      expect(node?.cwd).toBe(cwd);
      expect(node?.workdir).toBe(workdir);
      expect(
        graphSchema.parse(graph).nodes.find(({ tool }) => tool === "exec")
          ?.workdir
      ).toBe(workdir);
    }
  );
});

const branch = "feature/caption";
const cwd = "/synthetic/caption-work";
const elsewhere = "/synthetic/caption-work-two";
const repo = "org/repo";

function research(directory: string): Transcript {
  const capture = new Transcript("workspace", 20, cwd);
  capture.user("Investigate why the caption is clipped and report back.");
  capture.call(
    "Bash",
    { command: "rg caption src", workdir: directory },
    "src/view.ts: caption"
  );
  capture.answer("The caption width is fixed in the view.", "end_turn");
  return capture;
}

function publish(capture: Transcript, branches: readonly string[]): void {
  capture.user("Fix it and publish the branch.");
  for (const name of branches) {
    capture.call(
      "Bash",
      { command: `git push -u origin ${name}` },
      `To github.com:${repo}.git\n * [new branch] ${name} -> ${name}`
    );
  }
  capture.answer("Published.", "end_turn");
}

function lines(capture: Transcript): string[] {
  return capture.jsonl().trim().split("\n");
}

async function graphOf(rows: string[], harness: Harness = Harness.Claude) {
  const segmentTape = new SegmentTape();
  const graph = await buildFlow(
    readLines(rows, { harness, segmentTape }),
    harness
  );
  graph.segments = segmentTape.finish();
  return graph;
}

function paidTo(ledger: WorkspaceLedger, index: TaskWrites, node?: Node) {
  const line = node?.line ?? 0;
  return ledger
    .pay({
      line,
      close: Number.POSITIVE_INFINITY,
      task: index.ownership.at(line),
      node,
      cwd: node?.cwd,
    })
    ?.map(({ recipient }) => recipient);
}
