import { describe, expect, it } from "vitest";
import { allocationTotals, attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { EvidenceHorizon } from "./paid-witnesses.ts";
import { readLines } from "./reader.ts";
import { Remainder } from "./recipient.ts";
import { SegmentKind } from "./segment-events.ts";
import { SegmentTape } from "./segment-tape.ts";
import { TaskWrites } from "./task-writes.ts";

const cwd = "/synthetic/display";
const repo = "example/display";
const branch = "feature/caption";
const artifact = { kind: ArtifactKind.Branch, id: branch, repo };
const pushCommand = `git push origin HEAD:refs/heads/${branch}`;
const printedPush = `To github.com:${repo}.git\n aaaaaaa..bbbbbbb HEAD -> ${branch}`;
const terminal = { chunk_id: "proof", exit_code: 0, output: printedPush };
const liveShell = { chunk_id: "start", session_id: 819, output: "" };
const wrappedPush = `const r = await tools.exec_command({cmd: ${JSON.stringify(pushCommand)}, workdir: ${JSON.stringify(cwd)}}); text(JSON.stringify(r));`;
const wrappedPoll =
  'const r = await tools.write_stdin({session_id: 819, chars: ""}); text(r);';

const sessionField = "r.session_id";
const sessionEcho = `if (${sessionField}) text(\`SESSION_ID=\${${sessionField}}\`);`;

type Payload = Record<string, unknown>;

function row(type: string, payload: Payload, fields?: Payload) {
  return JSON.stringify({ type, payload, ...fields });
}

function response(type: string, payload: Payload) {
  return row("response_item", { ...payload, type });
}

function session() {
  return row("session_meta", {
    id: "writer",
    cwd,
    git: { repository_url: `https://github.com/${repo}.git` },
  });
}

function start() {
  return [session(), prompt("Publish the caption branch.")];
}

function prompt(message: string) {
  return row("event_msg", { type: "user_message", message });
}

function wrapper(id: string, input: string) {
  return response("custom_tool_call", { call_id: id, name: "exec", input });
}

function result(id: string, output: unknown, isWait = false) {
  return response(isWait ? "function_call_output" : "custom_tool_call_output", {
    call_id: id,
    output,
  });
}

function wait(id: string, cell: string, args?: Payload) {
  return response("function_call", {
    call_id: id,
    name: "wait",
    arguments: JSON.stringify({
      cell_id: cell,
      yield_time_ms: 10_000,
      ...args,
    }),
  });
}

function running(cell: string) {
  return `Script running with cell ID ${cell}\nWall time 11.0 seconds\nOutput:\n`;
}

function completed(data: Payload, ...extra: string[]) {
  return [
    "Script completed\nWall time 0.2 seconds\nOutput:",
    JSON.stringify(data),
    ...extra,
  ].map((text) => ({ type: "input_text", text }));
}

function usage(total: number) {
  return row("event_msg", {
    type: "token_count",
    info: { total_token_usage: { input_tokens: total, output_tokens: total } },
  });
}

function answer(text: string) {
  return response("message", {
    role: "assistant",
    phase: "final_answer",
    content: [{ type: "output_text", text }],
  });
}

async function replay(raw: string[]) {
  const segmentTape = new SegmentTape();
  const graph = await buildFlow(
    readLines(raw, { harness: Harness.Codex, segmentTape }),
    Harness.Codex
  );
  graph.segments = segmentTape.finish();
  const writes = new TaskWrites(graph);
  const owner = graph.nodes.find(({ stepId }) => stepId === "push");
  return { graph, writes, owner };
}

async function publicationEvidence(raw: string[]) {
  const { graph, writes } = await replay(raw);
  const events =
    graph.segments?.filter(
      ({ kind }) => kind === SegmentKind.BranchPublication
    ) ?? [];
  return [...events, ...[...writes.processWrites().values()].flat()];
}

describe("delayed Codex publication receipts", () => {
  it("uses the outer wait terminal proof and preserves the original paid writer", async () => {
    const prefix = [
      ...start(),
      wrapper("push", wrappedPush),
      result("push", running("50")),
      usage(10),
      wait("first-wait", "50"),
      result("first-wait", running("50"), true),
      wait("finish-wait", "50"),
    ];
    const raw = [
      ...prefix,
      result("finish-wait", completed(terminal), true),
      usage(20),
      wait("repeat-wait", "50"),
      result("repeat-wait", completed(terminal), true),
      answer("Published the requested branch."),
    ];
    const pending = await replay(prefix);
    expect(attribute(pending.graph).rows[0]?.allocations).toMatchObject([
      { recipient: { kind: Remainder.Unknown } },
    ]);
    const { graph, writes, owner } = await replay(raw);
    if (!owner) {
      throw new Error("missing push writer");
    }
    const proof = prefix.length + 1;
    expect(writes.forCall(owner, proof - 1)).toEqual([]);
    expect(writes.forCall(owner, proof)).toMatchObject([
      { artifact, receipt: proof },
    ]);
    expect(
      graph.segments?.filter(
        ({ kind }) => kind === SegmentKind.BranchPublication
      )
    ).toMatchObject([{ call: 3, dispatchResult: 4, line: proof }]);
    const settled = attribute(graph);
    expect(settled.rows[0]?.allocations).toMatchObject([
      { recipient: artifact },
    ]);
    const paid = attribute(graph, {
      witnessHorizon: EvidenceHorizon.PaidClose,
    });
    expect(paid.rows[0]?.allocations).toMatchObject([
      { recipient: { kind: Remainder.Unknown } },
    ]);
    expect(allocationTotals(settled.rows)).toEqual(settled.totals);
    expect(settled).toEqual(attribute(graph));
  });

  it("closes the native shell reached through an outer wait with one empty poll", async () => {
    const prefix = [
      ...start(),
      wrapper("push", wrappedPush),
      result("push", running("823")),
      wait("dispatch-wait", "823"),
      result("dispatch-wait", completed(liveShell), true),
      wrapper("poll", wrappedPoll),
    ];
    expect(await publicationEvidence(prefix)).toEqual([]);
    const { graph, writes, owner } = await replay([
      ...prefix,
      result("poll", completed(terminal)),
      wrapper("duplicate-poll", wrappedPoll),
      result("duplicate-poll", completed(terminal)),
    ]);
    if (!owner) {
      throw new Error("missing push writer");
    }
    expect(
      graph.segments?.filter(
        ({ kind }) => kind === SegmentKind.BranchPublication
      )
    ).toMatchObject([{ call: 3, dispatchResult: 4, line: 8 }]);
    expect(writes.forCall(owner, 8)).toMatchObject([{ artifact, receipt: 8 }]);
    expect(writes.forTask(writes.ownership.at(3), 10)).toHaveLength(1);
  });

  it("joins a yielded poll back to its own earlier shell dispatch", async () => {
    const { graph, writes, owner } = await replay([
      ...start(),
      wrapper("push", wrappedPush),
      result("push", completed(liveShell)),
      wrapper("poll", wrappedPoll),
      result("poll", running("574")),
      wait("poll-wait", "574"),
      result("poll-wait", completed(terminal), true),
    ]);
    if (!owner) {
      throw new Error("missing push writer");
    }
    expect(
      graph.segments?.filter(
        ({ kind }) => kind === SegmentKind.BranchPublication
      )
    ).toMatchObject([{ call: 3, dispatchResult: 4, line: 8 }]);
    expect(writes.forCall(owner, 8)).toMatchObject([{ artifact, receipt: 8 }]);
  });

  it("recognizes clustered short push switches without a dry run", async () => {
    const { writes, owner } = await replay([
      ...start(),
      wrapper("push", wrappedPush.replace("git push", "git push -vu")),
      result("push", running("50")),
      wait("wait", "50"),
      result("wait", completed(terminal), true),
    ]);
    if (!owner) {
      throw new Error("missing push writer");
    }
    expect(writes.forCall(owner, 6)).toMatchObject([{ artifact, receipt: 6 }]);
  });

  it("settles a yielded poll after the dispatch displays its own native session", async () => {
    const { graph, writes, owner } = await replay(sessionEchoCapture());
    if (!owner) {
      throw new Error("missing push writer");
    }
    expect(writes.forCall(owner, 7)).toEqual([]);
    expect(writes.forCall(owner, 8)).toMatchObject([{ artifact, receipt: 8 }]);
    expect(
      graph.segments?.filter(
        ({ kind }) => kind === SegmentKind.BranchPublication
      )
    ).toMatchObject([{ call: 3, dispatchResult: 4, line: 8 }]);
  });

  it.each([
    [
      "different bound variable",
      sessionEcho.replace("${r.", "${s."),
      ["SESSION_ID=819"],
    ],
    [
      "different condition",
      sessionEcho.replace("if (r.session_id)", "if (r.output)"),
      ["SESSION_ID=819"],
    ],
    ["different rendered handle", sessionEcho, ["SESSION_ID=820"]],
    ["missing expected echo", sessionEcho, []],
    ["extra emission", sessionEcho, ["SESSION_ID=819", "extra"]],
  ])("rejects a session echo with %s", async (_case, echo, emissions) => {
    expect(
      await publicationEvidence(sessionEchoCapture(echo, emissions))
    ).toEqual([]);
  });

  it.each([
    [
      "wrong ref",
      { ...terminal, output: printedPush.replace(branch, "feature/decoy") },
    ],
    [
      "wrong repository",
      { ...terminal, output: printedPush.replace(repo, "other/display") },
    ],
    ["failed process", { ...terminal, exit_code: 1 }],
    ["interrupted process", { ...terminal, interrupted: true }],
    [
      "no change",
      {
        ...terminal,
        output: `To github.com:${repo}.git\nEverything up-to-date`,
      },
    ],
    [
      "same commit",
      { ...terminal, output: printedPush.replace("bbbbbbb", "aaaaaaa") },
    ],
    ["missing native envelope", { exit_code: 0, output: printedPush }],
    ["conflicting stdout", { ...terminal, output: "", stdout: printedPush }],
  ])("rejects a terminal result with %s", async (_case, data) => {
    expect(
      await publicationEvidence([
        ...start(),
        wrapper("push", wrappedPush),
        result("push", running("50")),
        wait("wait", "50"),
        result("wait", completed(data), true),
      ])
    ).toEqual([]);
  });

  it.each([
    [
      "dry run",
      wrappedPush.replace("git push", "git push -n"),
      "50",
      completed(terminal),
    ],
    [
      "clustered dry run",
      wrappedPush.replace("git push", "git push -vn"),
      "50",
      completed(terminal),
    ],
    ["different cell", wrappedPush, "51", completed(terminal)],
    [
      "mixed native output",
      wrappedPush,
      "50",
      completed(terminal, JSON.stringify(terminal)),
    ],
    [
      "output field only",
      wrappedPush.replace("JSON.stringify(r)", "r.output"),
      "50",
      completed(terminal),
    ],
    [
      "fabricated yield source",
      wrappedPush.replace("JSON.stringify(r)", JSON.stringify(terminal)),
      "50",
      completed(terminal),
    ],
    [
      "dynamic shell args",
      wrappedPush.replace("workdir:", "workdir: getDirectory(), decoy:"),
      "50",
      completed(terminal),
    ],
    ["empty proof", wrappedPush, "50", running("50")],
  ])("withholds a receipt for %s", async (_case, source, cell, output) => {
    expect(
      await publicationEvidence([
        ...start(),
        wrapper("push", source),
        result("push", running("50")),
        wait("wait", cell),
        result("wait", output, true),
      ])
    ).toEqual([]);
  });

  it.each([
    ["prompt task", [prompt("Switch tasks. Review another document.")]],
    ["resumed payer", [session()]],
    ["capture gap", ['{"type":']],
  ])("does not join across a %s boundary", async (_case, boundary) => {
    expect(
      await publicationEvidence([
        ...start(),
        wrapper("push", wrappedPush),
        result("push", running("50")),
        wait("wait", "50"),
        ...boundary,
        result("wait", completed(terminal), true),
      ])
    ).toEqual([]);
  });

  it("ignores a parent dispatch inherited by a child rollout", async () => {
    expect(
      await publicationEvidence([
        row("session_meta", {
          id: "writer",
          cwd,
          forked_from_id: "parent",
          subagent_history_start_ordinal: 4,
        }),
        ...[
          wrapper("push", wrappedPush),
          result("push", running("50")),
          wait("wait", "50"),
          result("wait", completed(terminal), true),
        ].map((line, ordinal) =>
          JSON.stringify({ ...JSON.parse(line), ordinal: ordinal + 2 })
        ),
      ])
    ).toEqual([]);
  });

  it("requires owned coordinates when a fork has no native history boundary", async () => {
    expect(
      await publicationEvidence([
        row("session_meta", { id: "writer", cwd, forked_from_id: "parent" }),
        wrapper("push", wrappedPush),
        result("push", running("50")),
        wait("wait", "50"),
        result("wait", completed(terminal), true),
        usage(10),
      ])
    ).toEqual([]);
  });

  it("fails closed when a live cell ID is reused", async () => {
    expect(
      await publicationEvidence([
        ...start(),
        wrapper("push", wrappedPush),
        result("push", running("50")),
        wrapper("decoy", wrappedPush),
        result("decoy", running("50")),
        wait("wait", "50"),
        result("wait", completed(terminal), true),
      ])
    ).toEqual([]);
  });

  it("withholds a cell when its wait is cancelled or claimed concurrently", async () => {
    const prefix = [
      ...start(),
      wrapper("push", wrappedPush),
      result("push", running("50")),
    ];
    expect(
      await publicationEvidence([
        ...prefix,
        wait("cancel", "50", { terminate: true }),
        wait("late", "50"),
        result("late", completed(terminal), true),
      ])
    ).toEqual([]);
    expect(
      await publicationEvidence([
        ...prefix,
        wait("first", "50"),
        wait("second", "50"),
        result("first", completed(terminal), true),
      ])
    ).toEqual([]);
  });

  it("fails closed when a native shell handle is reused", async () => {
    const decoy = wrappedPush.replace(pushCommand, "git status");
    expect(
      await publicationEvidence([
        ...start(),
        wrapper("push", wrappedPush),
        result("push", running("50")),
        wait("wait", "50"),
        result("wait", completed(liveShell), true),
        wrapper("decoy", decoy),
        result("decoy", completed(liveShell)),
        wrapper("poll", wrappedPoll),
        result("poll", completed(terminal)),
      ])
    ).toEqual([]);
  });

  it.each([
    ["different handle", wrappedPoll.replace("819", "820")],
    ["nonempty input", wrappedPoll.replace('chars: ""', 'chars: "change"')],
    ["omitted input", wrappedPoll.replace(', chars: ""', "")],
  ])("rejects an unbound native poll with %s", async (_case, poll) => {
    expect(
      await publicationEvidence([
        ...start(),
        wrapper("push", wrappedPush),
        result("push", running("50")),
        wait("wait", "50"),
        result("wait", completed(liveShell), true),
        wrapper("poll", poll),
        result("poll", completed(terminal)),
      ])
    ).toEqual([]);
  });

  it("does not mint another paid write for a matching atomic child", async () => {
    const child = row("event_msg", {
      type: "item_completed",
      item: {
        type: "CommandExecution",
        id: "native-child",
        parent_call_id: "push",
        command: pushCommand,
        cwd,
        exit_code: 0,
        aggregated_output: printedPush,
      },
    });
    const { writes, owner } = await replay([
      ...start(),
      wrapper("push", wrappedPush),
      result("push", running("50")),
      child,
      wait("wait", "50"),
      result("wait", completed(terminal), true),
    ]);
    if (!owner) {
      throw new Error("missing push writer");
    }
    const receipts = writes.forTask(writes.ownership.at(owner.line), 7);
    expect(receipts).toHaveLength(1);
    expect(receipts[0]).toMatchObject({
      artifact,
      call: { nestedIn: "push", stepId: "native-child" },
    });
  });

  it("keeps earlier closed chat and a standalone SHA lookup off a later push", async () => {
    const sha = "b".repeat(40);
    const { graph } = await replay([
      session(),
      prompt("Investigate the caption and report only in chat."),
      usage(10),
      answer("The caption is clear."),
      usage(20),
      prompt("Check this SHA separately."),
      response("function_call", {
        name: "exec_command",
        call_id: "sha-check",
        arguments: JSON.stringify({ cmd: `git show -s ${sha}`, workdir: cwd }),
      }),
      result("sha-check", `${sha} An earlier caption`, true),
      answer("The SHA exists."),
      usage(30),
      prompt("Publish the caption branch."),
      wrapper("push", wrappedPush),
      result("push", running("50")),
      wait("wait", "50"),
      result("wait", completed(terminal), true),
      usage(40),
      answer("Published."),
      usage(50),
    ]);
    const settled = attribute(graph);
    const [setupAndChat, chat, shaLookup, publication] = settled.rows;
    const firstShare = setupAndChat?.allocations.find(
      ({ recipient }) => recipient.kind === ArtifactKind.Branch
    );
    expect(firstShare?.recipient).toEqual(artifact);
    expect(firstShare?.usageBreakdown?.setup).toEqual(firstShare?.units);
    expect(
      [chat, shaLookup].map((item) =>
        item?.allocations.map(({ recipient }) => recipient)
      )
    ).toEqual([[{ kind: Remainder.Other }], [{ kind: Remainder.Other }]]);
    expect(publication?.allocations).toMatchObject([{ recipient: artifact }]);
  });
});

function sessionEchoCapture(
  echo = sessionEcho,
  emissions = ["SESSION_ID=819"]
) {
  return [
    ...start(),
    wrapper("push", `${wrappedPush.replace("JSON.stringify(r)", "r")} ${echo}`),
    result("push", completed(liveShell, ...emissions)),
    wrapper("poll", wrappedPoll),
    result("poll", running("574")),
    wait("wait", "574"),
    result("wait", completed(terminal), true),
  ];
}
