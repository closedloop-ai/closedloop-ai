import { describe, expect, it } from "vitest";
import { allocationTotals, attribute } from "./attribution.ts";
import { EffectVerdict } from "./effects.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import {
  EdgeKind,
  emptyTerms,
  type Node,
  NodeKind,
  Operation,
} from "./graph-model.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness, RecordKind, type Units, UsageSource } from "./model.ts";
import { Basis, decided, Reason, Remainder, unknown } from "./recipient.ts";
import { SegmentKind } from "./segment-events.ts";

describe("working segments in the allocator", () => {
  it("keeps receiptless segment scope unpaid", async () => {
    const result = attribute(await capture());
    expect(result.rows[0]?.allocations).toEqual([
      expect.objectContaining({
        basis: Basis.Remainder,
        recipient: { kind: Remainder.Unknown },
        units: { input: 8, output: 4 },
      }),
    ]);
    expect(allocationTotals(result.rows)).toEqual(result.totals);
  });

  it("keeps an unrelated lookup separate from a proven mutation", async () => {
    const graph = await capture();
    graph.nodes.push(
      node({
        index: 0,
        operation: Operation.Lookup,
        target: { kind: ArtifactKind.Document, id: "PRD-30" },
        failed: false,
        resultLine: 4,
      }),
      node({
        index: 1,
        operation: Operation.Mutate,
        effect: { kind: ArtifactKind.Document, id: "PRD-31" },
        resultLine: 4,
      })
    );
    const result = attribute(graph);
    expect(result.rows[0]?.allocations).toEqual([
      expect.objectContaining({
        basis: Basis.Remainder,
        recipient: { kind: Remainder.Unknown },
        units: { input: 4, output: 2 },
      }),
      expect.objectContaining({
        basis: Basis.Effect,
        recipient: { id: "PRD-31", kind: ArtifactKind.Document },
        units: { input: 4, output: 2 },
      }),
    ]);
    expect(allocationTotals(result.rows)).toEqual(result.totals);
  });

  it("keeps an unproved edit scope from receiving source read costs", async () => {
    const graph = await capture();
    graph.nodes.push(
      node({ index: 0, operation: Operation.Read }),
      node({
        index: 1,
        operation: Operation.Edit,
        scope: { kind: ArtifactKind.Document, id: "PRD-31" },
        requestId: "later",
      })
    );
    graph.edges.push({ from: 0, to: 1, kind: EdgeKind.File, weight: 1 });
    const allocations = attribute(graph).rows[0]?.allocations;
    expect(allocations).toMatchObject([
      {
        basis: Basis.Remainder,
        recipient: { kind: Remainder.Unknown },
        units: { input: 8, output: 4 },
      },
    ]);
  });

  it("preserves a traced recipient when a file edge reaches a verified effect", async () => {
    const graph = await capture();
    graph.nodes.push(
      node({ index: 0, operation: Operation.Read }),
      node({
        index: 1,
        operation: Operation.Mutate,
        effect: { kind: ArtifactKind.Document, id: "PRD-31" },
        resultLine: 4,
        requestId: "later",
      })
    );
    graph.edges.push({ from: 0, to: 1, kind: EdgeKind.File, weight: 1 });
    expect(attribute(graph).rows[0]?.allocations).toMatchObject([
      {
        basis: Basis.Use,
        recipient: { id: "PRD-31" },
        units: { input: 8, output: 4 },
      },
    ]);
  });

  it("keeps an unresolved dispatch and worker status Unknown", async () => {
    const graph = await capture();
    graph.nodes.push(
      node({ index: 0, operation: Operation.Launch }),
      node({
        index: 1,
        operation: Operation.Status,
        threadRefs: ["unlinked-worker"],
      })
    );
    expect(attribute(graph).rows[0]?.allocations).toMatchObject([
      {
        basis: Basis.Remainder,
        recipient: { kind: Remainder.Unknown },
        units: { input: 8, output: 4 },
      },
    ]);
  });

  it("keeps a proved artifact-free launch in Other", async () => {
    const graph = await capture();
    graph.nodes.push(node({ operation: Operation.Launch }));
    const result = attribute(graph, {
      launch: new Map([
        [
          0,
          [
            {
              basis: Basis.Launch,
              reason: Reason.Orchestration,
              recipient: { kind: Remainder.Other },
              weight: 1,
            },
          ],
        ],
      ]),
    });
    expect(result.rows[0]?.allocations).toMatchObject([
      {
        basis: Basis.Launch,
        recipient: { kind: Remainder.Other },
        units: { input: 8, output: 4 },
      },
    ]);
  });

  it("applies a confirmed incoming peer to unresolved local work before segment scope", async () => {
    const graph = await capture();
    graph.nodes.push(node({ operation: Operation.Read }));
    const peer = decided(
      { kind: ArtifactKind.Document, id: "PLN-20" },
      Basis.Launch,
      Reason.PeerWork
    );
    const result = attribute(graph, {
      child: new Map([[0, [peer]]]),
      confirmedChildProcesses: new Set([0]),
    });
    expect(result.rows[0]?.allocations).toMatchObject([
      { recipient: peer.recipient, units: { input: 8, output: 4 } },
    ]);
  });

  it("retains an incoming conflict and a local conflict even with a segment and a linked tool", async () => {
    const graph = await capture();
    graph.nodes.push(
      node({ operation: Operation.Read }),
      node({
        index: 1,
        operation: Operation.Mutate,
        effectVerdict: EffectVerdict.Conflict,
      })
    );
    const peer = decided(
      { kind: ArtifactKind.Document, id: "PLN-20" },
      Basis.Launch,
      Reason.PeerWork
    );
    const result = attribute(graph, {
      child: new Map([[0, [unknown(Reason.Conflict)]]]),
      launch: new Map([[1, [peer]]]),
    });
    expect(result.rows[0]?.allocations).toMatchObject([
      {
        recipient: { kind: Remainder.Unknown },
        reason: Reason.Conflict,
        units: { input: 8, output: 4 },
      },
    ]);
  });

  it("reserves every proved integer share before consolidating two fallback recipients", async () => {
    const graph = await capture({ input: 4, output: 1, cache_read: 2 });
    const effect = { kind: ArtifactKind.Document, id: "PLN-20" };
    graph.nodes.push(
      node({ operation: Operation.Mutate, effect, resultLine: 4 }),
      node({
        index: 1,
        operation: Operation.Read,
        scope: { kind: ArtifactKind.Issue, id: "ISS-501" },
      }),
      node({
        index: 2,
        operation: Operation.Read,
        scope: { kind: ArtifactKind.Issue, id: "ISS-502" },
      })
    );
    const before = attribute({ ...graph, segments: [] });
    const result = attribute(graph);
    expect(result.rows[0]?.allocations).toMatchObject([
      {
        recipient: effect,
        basis: Basis.Effect,
        units: { input: 2, output: 1, cache_read: 1 },
      },
      {
        recipient: { kind: Remainder.Unknown },
        basis: Basis.Remainder,
        units: { input: 2, cache_read: 1 },
      },
    ]);
    expect(result.rows[0]?.allocations[0]?.units).toEqual(
      before.rows[0]?.allocations[0]?.units
    );
    expect(allocationTotals(result.rows)).toEqual(result.totals);
  });

  it("keeps a conflicting mutation in Unknown", async () => {
    const graph = await capture();
    graph.nodes.push(
      node({
        operation: Operation.Mutate,
        effectVerdict: EffectVerdict.Conflict,
      })
    );
    const [allocation] = attribute(graph).rows[0]?.allocations ?? [];
    expect(allocation?.recipient.kind).toBe(Remainder.Unknown);
  });
});

async function capture(units: Units = { input: 8, output: 4 }) {
  const graph = await buildFlow(
    [
      {
        kind: RecordKind.Usage,
        id: "payment",
        line: 4,
        units,
        source: UsageSource.Response,
      },
    ],
    Harness.Codex
  );
  graph.ledger.requests = graph.ledger.requests.map((request) => ({
    ...request,
    parts: { own: request.units, carry: {}, overhead: {} },
  }));
  return {
    ...graph,
    segments: [{ line: 1, kind: SegmentKind.Directive, targets: ["ISS-500"] }],
  };
}

function node(values: Partial<Node>): Node {
  return {
    bytes: 1,
    index: 0,
    kind: NodeKind.Call,
    line: 2,
    requestId: "payment",
    turn: 1,
    evidence: emptyTerms(),
    produces: emptyTerms(),
    ...values,
  };
}
