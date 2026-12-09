import type { CaptureSpool } from "./corpus-spool.ts";
import { type Artifact, ArtifactKind, artifactKey } from "./evidence-terms.ts";
import { type CaptureGraph, type Node, Operation } from "./graph-model.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import { Basis, type Decision, decided, Reason } from "./recipient.ts";
import { TaskWrites } from "./task-writes.ts";

export type AwaitedChild = {
  start: string;
  writes: readonly { artifact: Artifact; time: string }[];
};

type Family = Map<string, { capture: number; start?: string }[]>;

export async function childFamily(
  captures: readonly number[],
  spool: CaptureSpool
): Promise<Family | undefined> {
  if (!receiptFeatures.awaitedWrites) {
    return;
  }
  const family: Family = new Map();
  for (const capture of captures) {
    const graph = await spool.load(capture);
    const parent = graph.ledger.threads[0]?.parentId;
    if (parent) {
      const children = family.get(parent) ?? [];
      children.push({ capture, start: graph.ledger.threads[0]?.time });
      family.set(parent, children);
    }
  }
  return family;
}

export async function awaitedChildren(
  graph: CaptureGraph,
  family: Family | undefined,
  spool: CaptureSpool,
  cache: Map<number, AwaitedChild["writes"]>
): Promise<AwaitedChild[] | undefined> {
  if (!family) {
    return;
  }
  const children: AwaitedChild[] = [];
  for (const thread of graph.ledger.threads) {
    for (const child of family.get(thread.id) ?? []) {
      let writes = cache.get(child.capture);
      if (!writes) {
        writes = verifiedWrites(await spool.load(child.capture));
        cache.set(child.capture, writes);
      }
      if (writes.length && child.start) {
        children.push({ start: child.start, writes });
      }
    }
  }
  return children;
}

export function awaitedPayment(
  node: Node | undefined,
  children: readonly AwaitedChild[] | undefined
): Decision[] | undefined {
  if (
    !(
      node?.operation === Operation.Wait &&
      node.time &&
      node.resultTime &&
      children?.length
    )
  ) {
    return;
  }
  const begun = node.time;
  const ended = node.resultTime;
  const paid = new Map<string, Artifact>();
  for (const child of children) {
    if (child.start > begun) {
      continue;
    }
    for (const write of child.writes) {
      if (write.time >= begun && write.time <= ended) {
        paid.set(artifactKey(write.artifact), write.artifact);
      }
    }
  }
  return paid.size
    ? [...paid.values()].map((artifact) =>
        decided(artifact, Basis.Trace, Reason.ChildDeliverable)
      )
    : undefined;
}

export function verifiedWrites(graph: CaptureGraph): AwaitedChild["writes"] {
  const index = new TaskWrites(graph);
  return index.ledgerWrites(Number.POSITIVE_INFINITY).flatMap((write) => {
    const artifact = index.canonical(
      write.artifact,
      write.call.line,
      Number.POSITIVE_INFINITY
    );
    const time = write.call.resultTime ?? write.call.time;
    return artifact && time && !write.statusOnly && paidKinds.has(artifact.kind)
      ? [{ artifact, time }]
      : [];
  });
}

const paidKinds = new Set<string>([
  ArtifactKind.Branch,
  ArtifactKind.Document,
  ArtifactKind.Issue,
]);
