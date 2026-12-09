import { type Artifact, ArtifactKind, artifactKey } from "./evidence-terms.ts";
import {
  type CaptureGraph,
  type Node,
  NodeKind,
  Operation,
} from "./graph-model.ts";
import type { LinkMix } from "./launch-routing.ts";
import type { MaterialReceipt } from "./report-material.ts";
import { unique } from "./segment-events.ts";

export type ConsumedReport = {
  node: number;
  worker: string;
  mix: LinkMix;
};

type SupportedWrite = { artifact: Artifact; receipt: number };

export class ReportWriteContext {
  private readonly writesByNode = new Map<number, SupportedWrite[]>();
  private readonly consumed = new Map<number, SupportedWrite[]>();
  private readonly mergeGates = new Map<number, SupportedWrite[]>();
  private readonly statusReceipts = new Map<number, SupportedWrite>();
  private readonly materialReadbacks: ReadonlySet<number>;
  private readonly materialReceipts: ReadonlyMap<number, MaterialReceipt>;

  private readonly sameProcess: (left: number, right: number) => boolean;

  constructor(
    graph: CaptureGraph,
    sameProcess: (left: number, right: number) => boolean
  ) {
    this.sameProcess = sameProcess;
    this.materialReadbacks = new Set(graph.handbacks?.materialReadbacks);
    this.materialReceipts = new Map(
      (graph.handbacks?.materialReceipts ?? []).map((receipt) => [
        receipt.node,
        receipt,
      ])
    );
  }

  recordWrite(node: number, write: SupportedWrite): void {
    appendWrite(this.writesByNode, node, write);
  }

  recordStatus(node: number, write: SupportedWrite): void {
    this.statusReceipts.set(node, write);
  }

  isReadback(node: number): boolean {
    return this.materialReadbacks.has(node);
  }

  consumedBy(node: number, close: number): readonly SupportedWrite[] {
    const writes = this.mergeGates.get(node) ?? this.consumed.get(node) ?? [];
    return writes.filter(({ receipt }) => receipt <= close);
  }

  bind(graph: CaptureGraph): ConsumedReport[] {
    this.bindMergeGates(graph);
    return this.bindMaterial(graph);
  }

  private bindMaterial(graph: CaptureGraph): ConsumedReport[] {
    const reports = new Map<
      string,
      { node: number; worker: string; writes: SupportedWrite[] }
    >();
    for (const use of graph.handbacks?.materialUses ?? []) {
      const source = graph.nodes[use.source];
      const sink = graph.nodes[use.sink];
      if (
        !(
          source &&
          sink &&
          this.sameProcess(source.line, sink.line) &&
          this.sameProcess(use.received, sink.line)
        )
      ) {
        continue;
      }
      const writes = this.writesForSink(sink, graph.nodes);
      if (!writes.length) {
        continue;
      }
      const read = use.worker ? use.paidRead : use.source;
      if (read !== undefined) {
        for (const write of writes) {
          appendWrite(this.consumed, read, write);
        }
      }
      if (!use.worker) {
        continue;
      }
      const key = JSON.stringify([use.source, use.worker]);
      const report = reports.get(key) ?? {
        node: use.source,
        worker: use.worker,
        writes: [],
      };
      report.writes.push(...writes);
      reports.set(key, report);
    }
    return Array.from(reports.values(), ({ node, worker, writes }) => ({
      node,
      worker,
      mix: {
        known: true,
        items: distinctArtifacts(writes).map((artifact) => ({
          artifact,
          weight: 1,
        })),
      },
    }));
  }

  private writesForSink(
    sink: Node,
    nodes: readonly Node[]
  ): readonly SupportedWrite[] {
    const comment = this.materialReceipts.get(sink.index);
    if (
      comment &&
      !comment.directory &&
      this.sameProcess(sink.line, comment.line)
    ) {
      return [{ artifact: comment.artifact, receipt: comment.line }];
    }
    const direct = this.writesByNode
      .get(sink.index)
      ?.filter(({ artifact }) => artifact.kind !== ArtifactKind.PullRequest);
    if (direct?.length) {
      return direct;
    }
    if (
      sink.operation !== Operation.Edit ||
      sink.failed ||
      sink.resultLine === undefined
    ) {
      return [];
    }
    const path = unique(sink.evidence.paths);
    if (!path) {
      return [];
    }
    return this.publishedEdit(sink, path, sink.resultLine, nodes);
  }

  private publishedEdit(
    sink: Node,
    path: string,
    editedAt: number,
    nodes: readonly Node[]
  ): readonly SupportedWrite[] {
    for (let index = sink.index + 1; index < nodes.length; index += 1) {
      const node = nodes[index];
      if (!(node && this.sameProcess(node.line, sink.line))) {
        break;
      }
      if (
        node.operation === Operation.Edit &&
        !node.failed &&
        node.evidence.paths.includes(path)
      ) {
        break;
      }
      const published = this.materialReceipts.get(node.index);
      if (
        published?.directory &&
        path.startsWith(`${published.directory}/`) &&
        node.line > editedAt &&
        node.turn === sink.turn &&
        (!sink.branch || sink.branch.id === published.artifact.id) &&
        this.sameProcess(node.line, published.line)
      ) {
        return [{ artifact: published.artifact, receipt: published.line }];
      }
    }
    return [];
  }

  private bindMergeGates(graph: CaptureGraph): void {
    const checks = new Set(graph.handbacks?.mergeChecks);
    if (!checks.size) {
      return;
    }
    const statuses = new Set(graph.handbacks?.statusCalls);
    const calls = graph.nodes.filter(({ kind }) => kind === NodeKind.Call);
    for (const [index, check] of calls.entries()) {
      if (!checks.has(check.index) || check.resultLine === undefined) {
        continue;
      }
      const first = calls[index + 1];
      const second = calls[index + 2];
      if (
        !(
          first &&
          second &&
          first.requestId &&
          first.requestId === second.requestId &&
          first.requestId !== check.requestId &&
          first.turn === check.turn &&
          this.sameProcess(check.line, second.line) &&
          check.resultLine < first.line &&
          statuses.has(first.index) &&
          statuses.has(second.index)
        )
      ) {
        continue;
      }
      const next = calls[index + 3];
      if (next?.requestId === first.requestId) {
        continue;
      }
      const writes = [first, second].flatMap(({ index: node }) => {
        const native = this.writesByNode.get(node);
        const status = this.statusReceipts.get(node);
        return native ?? (status ? [status] : []);
      });
      if (distinctArtifacts(writes).length === 2) {
        this.mergeGates.set(check.index, writes);
      }
    }
  }
}

function distinctArtifacts(writes: readonly SupportedWrite[]): Artifact[] {
  return [
    ...new Map(
      writes.map(({ artifact }) => [artifactKey(artifact), artifact])
    ).values(),
  ];
}

function appendWrite(
  index: Map<number, SupportedWrite[]>,
  node: number,
  write: SupportedWrite
): void {
  const writes = index.get(node);
  if (writes) {
    writes.push(write);
  } else {
    index.set(node, [write]);
  }
}
