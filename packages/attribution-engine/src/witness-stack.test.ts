import { describe, expect, it } from "vitest";
import { allocationTotals, attribute } from "./attribution.ts";
import { EffectVerdict } from "./effects.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { emptyTerms, type Node, NodeKind, Operation } from "./graph-model.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness, RecordKind, UsageSource } from "./model.ts";
import { EvidenceHorizon } from "./paid-witnesses.ts";
import { Basis, decided, Reason, Remainder, unknown } from "./recipient.ts";
import { SegmentKind as Kind, type SegmentEvent } from "./segment-events.ts";

describe("complete output witnesses", () => {
  it("leaves a PR read without a write unresolved", async () => {
    const graph = await capture(
      [directive, pullRead],
      [call({ operation: Operation.Review, resultLine: 6 })]
    );
    const result = attribute(graph);
    expect(result.rows[0]?.allocations).toMatchObject([
      {
        recipient: { kind: Remainder.Unknown },
        units: { input: 12, output: 6, cache_read: 8 },
      },
    ]);
    expect(allocationTotals(result.rows)).toEqual(result.totals);
  });

  it("keeps two receiptless sibling calls Unknown", async () => {
    const graph = await capture(
      [directive, pullRead],
      [
        call({ operation: Operation.Review, resultLine: 6 }),
        call({ index: 1, stepId: "sibling" }),
      ]
    );
    expect(destinations(attribute(graph))).toEqual([Remainder.Unknown]);
  });

  it("leaves an unrelated document lookup without a write unresolved", async () => {
    const graph = await capture(
      [directive, settled(Kind.DocumentRead, ["PRD-30"])],
      [
        call({
          operation: Operation.Lookup,
          resultLine: 6,
          target: { kind: ArtifactKind.Document, id: "PRD-30" },
        }),
      ]
    );
    expect(destinations(attribute(graph))).toEqual([Remainder.Unknown]);
  });

  it("binds a checked PR action to its earlier publication in the same live checkout", async () => {
    const publication = {
      line: 1,
      kind: Kind.PullCreate,
      targets: ["org/repo#38"],
      cwd: "/repo",
    };
    const callReceipt = { ...pullRead, cwd: "/repo" };
    const node = call({
      operation: Operation.Lookup,
      resultLine: 6,
      cwd: "/repo",
    });
    const writer = call({
      line: 1,
      requestId: "earlier",
      operation: Operation.Mutate,
      resultLine: 1,
      effect: pull,
      cwd: "/repo",
      pullHeads: [{ pull, branch: "feature/display" }],
    });
    const graph = await capture(
      [publication, directive, callReceipt],
      [writer, call({ ...node, index: 1 })]
    );
    const options = {
      confirmedChildProcesses: new Set([0]),
      child: new Map([[0, [unknown(Reason.Conflict)]]]),
    };
    expect(destinations(attribute(graph, options))).toEqual([
      "feature/display",
    ]);
    graph.segments[2] = { ...callReceipt, targets: ["other/repo#38"] };
    expect(destinations(attribute(graph, options))).toEqual([
      Remainder.Unknown,
    ]);
    graph.segments[2] = callReceipt;
    graph.segments.splice(1, 0, {
      line: 2,
      kind: Kind.CheckoutIntent,
      cwd: "/repo",
      targets: [],
    });
    expect(destinations(attribute(graph, options))).toEqual([
      Remainder.Unknown,
    ]);
  });

  it("keeps saved files without a branch write unresolved across price classes", async () => {
    const graph = await capture(
      [
        directive,
        settled(Kind.SavedFile, ["notice.md"], 4, "/project/docs/notice.md"),
        settled(Kind.SavedFile, ["guide.md"], 5, "/project/docs/guide.md"),
      ],
      [
        call({ operation: Operation.Edit, resultLine: 6 }),
        call({ index: 1, line: 5, operation: Operation.Edit, resultLine: 6 }),
      ]
    );
    expect(attribute(graph).rows[0]?.allocations).toMatchObject([
      {
        recipient: { kind: Remainder.Unknown },
        units: { input: 12, output: 6, cache_read: 8 },
      },
    ]);
  });

  it("does not collapse two distinct saved paths that share a basename", async () => {
    const graph = await capture(
      [
        directive,
        settled(Kind.SavedFile, ["notes.md"], 4, "/project/docs/notes.md"),
        settled(Kind.SavedFile, ["notes.md"], 5, "/project/test/notes.md"),
      ],
      [
        call({ operation: Operation.Edit, resultLine: 6 }),
        call({ index: 1, line: 5, operation: Operation.Edit, resultLine: 6 }),
      ]
    );
    expect(destinations(attribute(graph))).toEqual([Remainder.Unknown]);
  });

  it("does not borrow a sibling process’s settled result on the same tape", async () => {
    const graph = await capture(
      [directive, pullRead],
      [call({ operation: Operation.Review, resultLine: 6 })]
    );
    graph.ledger.threads.push(
      {
        kind: RecordKind.Thread,
        line: 1,
        id: "first",
        sessionId: "owner",
        resumed: false,
      },
      {
        kind: RecordKind.Thread,
        line: 5,
        id: "second",
        sessionId: "owner",
        resumed: true,
      }
    );
    expect(destinations(attribute(graph))).toEqual([Remainder.Unknown]);
  });
  it("routes a confirmed payer’s exact saved file through its completed branch write", async () => {
    const graph = await capture(
      [settled(Kind.SavedFile, ["report.md"], 4, "/project/report.md")],
      [
        call({
          operation: Operation.Edit,
          resultLine: 6,
          branch: displayBranch,
          evidence: { ...emptyTerms(), paths: ["/project/report.md"] },
        }),
        call({
          index: 1,
          line: 7,
          requestId: "commit",
          resultLine: 8,
          effect: displayBranch,
          cwd: "/project",
        }),
      ]
    );
    const child = new Map([[0, [unknown(Reason.Conflict)]]]);
    expect(destinations(attribute(graph, { child }))).toEqual([
      "feature/display",
    ]);
    const options = { child, confirmedChildProcesses: new Set([0]) };
    expect(destinations(attribute(graph, options))).toEqual([
      "feature/display",
    ]);
    graph.nodes[0] = call({
      operation: Operation.Edit,
      resultLine: 6,
      effectVerdict: EffectVerdict.Conflict,
    });
    expect(destinations(attribute(graph, options))).toEqual([
      Remainder.Unknown,
    ]);
  });
});

describe("paid action fallback", () => {
  it("keeps a literal batch of source reads unpaid", async () => {
    const graph = await capture(
      [reset, settled(Kind.PaidRead, ["ISS-610", "ISS-611"])],
      [call({ operation: Operation.Other, resultLine: 6 })]
    );
    expect(attribute(graph).rows[0]?.allocations).toMatchObject([
      {
        recipient: { kind: Remainder.Unknown },
        units: { input: 12, output: 6, cache_read: 8 },
      },
    ]);
  });

  it("does not let a segment pay receiptless reads", async () => {
    const graph = await capture(
      [directive, settled(Kind.PaidRead, ["ISS-610", "ISS-611"])],
      [call({ operation: Operation.Other, resultLine: 6 })]
    );
    expect(destinations(attribute(graph))).toEqual([Remainder.Unknown]);
  });

  it("keeps a status report unpaid with only a named subject", async () => {
    const report = {
      kind: Kind.PaidReport,
      line: 4,
      callTurn: 2,
      targets: ["PLN-30"],
    };
    const graph = await capture(
      [{ ...reset, hints: ["PLN-30"] }, report],
      [call({ kind: NodeKind.Answer })]
    );
    expect(destinations(attribute(graph))).toEqual([Remainder.Unknown]);
    graph.segments[0] = reset;
    expect(destinations(attribute(graph))).toEqual([Remainder.Unknown]);
  });

  it("rejects inherited, failed, and uncommissioned lookup references", async () => {
    const graph = await capture(
      [reset, settled(Kind.PaidRead, ["ISS-610"], 1)],
      [
        call({
          operation: Operation.Other,
          failed: true,
          evidence: {
            ...emptyTerms(),
            artifacts: [{ kind: ArtifactKind.Issue, id: "ISS-611" }],
          },
        }),
      ]
    );
    expect(destinations(attribute(graph))).toEqual([Remainder.Unknown]);
  });
});

describe("confirmed child deliverables", () => {
  it("uses the confirmed parent write when the child only reads the PR", async () => {
    const graph = await capture(
      [directive, pullRead],
      [
        call({ operation: Operation.Review, resultLine: 6 }),
        call({ index: 1, line: 5, operation: Operation.Read, resultLine: 7 }),
      ]
    );
    expect(destinations(attribute(graph, confirmedChild))).toEqual(["ISS-500"]);
    expect(destinations(attribute(graph, unconfirmedChild))).toEqual([
      Remainder.Unknown,
    ]);
  });

  it("switches to the child’s own persisted plan on a later paid readback", async () => {
    const graph = await capture(
      [
        { ...directive, line: 1 },
        {
          line: 2,
          kind: Kind.DocumentCreate,
          targets: ["PLN-30"],
          verified: true,
          call: 1,
          callTurn: 1,
        },
        { ...directive, line: 3, targets: ["PLN-30"] },
        {
          ...settled(Kind.DocumentRead, ["PLN-30"]),
          callTurn: 3,
          verified: true,
        },
      ],
      [
        call({
          line: 1,
          resultLine: 2,
          operation: Operation.Mutate,
          effect: plan,
          requestId: "plan-write",
        }),
        call({
          index: 1,
          operation: Operation.Lookup,
          resultLine: 6,
          target: plan,
        }),
      ]
    );
    expect(destinations(attribute(graph, confirmedChild))).toEqual(["PLN-30"]);
    expect(destinations(attribute(graph, unconfirmedChild))).toEqual([
      "PLN-30",
    ]);
    const conflictingParent = {
      ...confirmedChild,
      child: new Map([[0, [unknown(Reason.Conflict)]]]),
    };
    expect(destinations(attribute(graph, conflictingParent))).toEqual([
      "PLN-30",
    ]);
    graph.nodes.push(call({ index: 2, line: 5, operation: Operation.Read }));
    expect(destinations(attribute(graph, conflictingParent))).toEqual([
      "PLN-30",
      Remainder.Unknown,
    ]);
  });

  it("uses a child’s verified plan status transition for a subsequent paid readback", async () => {
    const update = {
      kind: Kind.DocumentWrite,
      line: 2,
      call: 1,
      callTurn: 1,
      detail: "status",
      verified: true as const,
      targets: ["PLN-30"],
    };
    const graph = await capture(
      [
        { ...directive, line: 1 },
        update,
        { ...directive, line: 3 },
        {
          ...settled(Kind.DocumentRead, ["PLN-30"]),
          verified: true,
          callTurn: 3,
        },
      ],
      [
        call({
          line: 1,
          operation: Operation.Mutate,
          requestId: "earlier",
          effect: plan,
          resultLine: 2,
        }),
        call({
          index: 1,
          operation: Operation.Lookup,
          resultLine: 6,
          target: plan,
        }),
      ]
    );
    expect(destinations(attribute(graph, confirmedChild))).toEqual(["PLN-30"]);
    graph.segments[1] = { ...update, verified: undefined };
    const write = graph.nodes[0];
    if (write) {
      write.effect = undefined;
    }
    expect(destinations(attribute(graph, confirmedChild))).toEqual(["ISS-500"]);
  });

  it("keeps a commissioned file without a branch write unresolved in its own phase", async () => {
    const later = {
      ...settled(Kind.SavedFile, ["report.md"], 9, "/project/report.md"),
      line: 10,
    };
    const graph = await capture(
      [
        {
          ...directive,
          hints: ["report.md"],
          declared: ["ISS-500"],
          commissioned: ["report.md"],
        },
        later,
      ],
      [call({ operation: Operation.Edit, resultLine: 6 })]
    );
    expect(destinations(attribute(graph, confirmedChild))).toEqual([
      Remainder.Unknown,
    ]);
    expect(
      destinations(
        attribute(graph, {
          ...confirmedChild,
          witnessHorizon: EvidenceHorizon.PaidClose,
        })
      )
    ).toEqual([Remainder.Unknown]);
    graph.segments.push({
      ...later,
      line: 11,
      call: 10,
      proofPath: "/other/report.md",
    });
    expect(destinations(attribute(graph, confirmedChild))).toEqual([
      Remainder.Unknown,
    ]);
    graph.segments.pop();
    graph.segments.splice(1, 0, {
      ...directive,
      line: 9,
      targets: ["ISS-600"],
    });
    expect(destinations(attribute(graph, confirmedChild))).toEqual([
      Remainder.Unknown,
    ]);
  });

  it("keeps the reassigned issue when the child merely looks up a prior PR", async () => {
    const graph = await capture(
      [
        {
          line: 1,
          kind: Kind.PullRead,
          targets: ["org/repo#38"],
          detail: "review",
        },
        directive,
        pullRead,
      ],
      [call({ operation: Operation.Lookup, resultLine: 6, target: pull })]
    );
    expect(destinations(attribute(graph, confirmedChild))).toEqual(["ISS-500"]);
  });

  it("retains both direct receipts and the unbound review share", async () => {
    const graph = await capture(
      [directive, pullRead],
      [
        call({ operation: Operation.Review, resultLine: 6 }),
        call({
          index: 1,
          line: 5,
          operation: Operation.Mutate,
          effect: issue,
          resultLine: 7,
        }),
        call({
          index: 2,
          line: 6,
          operation: Operation.Mutate,
          effect: plan,
          resultLine: 7,
        }),
      ]
    );
    expect(destinations(attribute(graph, confirmedChild))).toEqual([
      Remainder.Unknown,
      "ISS-500",
      "PLN-30",
    ]);
  });
});

async function capture(segments: SegmentEvent[], nodes: Node[]) {
  const graph = await buildFlow(
    [
      {
        kind: RecordKind.Usage,
        id: "payment",
        line: 8,
        units: { input: 12, output: 6, cache_read: 8 },
        source: UsageSource.Response,
      },
    ],
    Harness.Codex
  );
  graph.ledger.requests = graph.ledger.requests.map((request) => ({
    ...request,
    parts: { own: request.units, carry: {}, overhead: {} },
  }));
  return { ...graph, nodes, segments };
}

function call(fields: Partial<Node>): Node {
  return {
    bytes: 1,
    evidence: emptyTerms(),
    index: 0,
    kind: NodeKind.Call,
    line: 4,
    produces: emptyTerms(),
    requestId: "payment",
    stepId: "tool",
    turn: 1,
    ...fields,
  };
}

function settled(
  kind: Kind,
  targets: string[],
  line = 4,
  proofPath?: string
): SegmentEvent {
  return { line: 6, call: line, callTurn: 2, kind, targets, proofPath };
}

function destinations(result: ReturnType<typeof attribute>): string[] {
  return (result.rows[0]?.allocations ?? []).map(({ recipient }) =>
    "id" in recipient ? recipient.id : recipient.kind
  );
}

const directive = { line: 2, kind: Kind.Directive, targets: ["ISS-500"] };
const reset = { line: 2, kind: Kind.Reset, targets: [] };
const pull = { kind: ArtifactKind.PullRequest, id: "38", repo: "org/repo" };
const pullRead = settled(Kind.PullRead, ["org/repo#38"]);

const issue = { kind: ArtifactKind.Issue, id: "ISS-500" };
const displayBranch = { kind: ArtifactKind.Branch, id: "feature/display" };
const plan = { kind: ArtifactKind.Document, id: "PLN-30" };
const incomingIssue = decided(issue, Basis.Launch, Reason.PeerWork);
const unconfirmedChild = { child: new Map([[0, [incomingIssue]]]) };
const confirmedChild = {
  ...unconfirmedChild,
  confirmedChildProcesses: new Set([0]),
};
