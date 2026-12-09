import { artifactKey, type Terms } from "./evidence-terms.ts";
import { type Edge, EdgeKind, type Node, Operation } from "./graph-model.ts";

type Holder = { node: Node; recordId?: string };

export class FlowIndex {
  readonly edges: Edge[] = [];
  private readonly setupNames = new Set<string>();
  private readonly names = new Map<string, Holder>();
  private readonly artifacts = new Map<string, Holder>();
  private readonly files = new Map<string, Holder>();
  private readonly reads = new Map<string, Holder>();
  private summaries = new Map<string, Holder>();

  excludeSetup(data: Terms): void {
    for (const name of data.names) {
      this.setupNames.add(name);
    }
  }

  compact(retainedIds: readonly string[]): void {
    const retained = new Set(retainedIds);
    this.summaries = new Map(this.names);
    prune(this.names, retained);
    prune(this.artifacts, retained);
    prune(this.files, retained);
    prune(this.reads, retained);
  }

  alias(summary: Terms): void {
    for (const name of summary.names) {
      const prior = this.summaries.get(name);
      if (prior) {
        this.names.set(name, prior);
      }
    }
    this.summaries.clear();
  }

  consume(node: Node): void {
    const names = new Map<number, number>();
    const files = new Map<number, number>();
    const artifacts = new Map<number, number>();
    for (const artifact of node.evidence.artifacts) {
      addHit(artifacts, this.artifacts.get(artifactKey(artifact)), node);
    }
    for (const key of node.evidence.names) {
      if (!this.setupNames.has(key)) {
        addHit(names, this.names.get(key), node);
      }
    }
    for (const path of node.evidence.paths) {
      const last =
        node.operation === Operation.Edit ? this.reads.get(path) : undefined;
      addHit(files, last ?? this.files.get(path), node);
    }
    this.addEdges(names, node.index, EdgeKind.Name);
    this.addEdges(files, node.index, EdgeKind.File);
    this.addEdges(artifacts, node.index, EdgeKind.IdReference);
  }

  publish(node: Node, data: Terms, recordId?: string): void {
    const holder = { node, recordId };
    for (const artifact of data.artifacts) {
      this.artifacts.set(artifactKey(artifact), holder);
    }
    for (const name of data.names) {
      if (!this.setupNames.has(name)) {
        this.names.set(name, holder);
      }
    }
    for (const path of data.paths) {
      this.files.set(path, holder);
      if (node.operation === Operation.Read) {
        this.reads.set(path, holder);
      }
    }
  }

  private addEdges(
    hits: ReadonlyMap<number, number>,
    to: number,
    kind: EdgeKind
  ): void {
    for (const [from, weight] of hits) {
      this.edges.push({ from, to, kind, weight });
    }
  }
}

function prune(
  index: Map<string, Holder>,
  retained: ReadonlySet<string>
): void {
  for (const [key, holder] of index) {
    if (!(holder.recordId && retained.has(holder.recordId))) {
      index.delete(key);
    }
  }
}

function addHit(
  hits: Map<number, number>,
  holder: Holder | undefined,
  node: Node
): void {
  if (holder && holder.node.index < node.index) {
    const from = holder.node.index;
    hits.set(from, (hits.get(from) ?? 0) + 1);
  }
}
