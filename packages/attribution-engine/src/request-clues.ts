import type { CrossEdge } from "./cross-session.ts";
import { type Artifact, artifactKey } from "./evidence-terms.ts";
import { type CaptureGraph, EdgeKind, type Node } from "./graph-model.ts";
import { type LedgerRequest, processAtLine } from "./ledger.ts";

export type ArtifactClue = {
  artifact: Artifact;
  kind: EdgeKind;
  line: number;
};

type Clues = Map<string, ArtifactClue>;

export function requestClues(
  graph: CaptureGraph,
  cross: readonly CrossEdge[]
): (request: LedgerRequest) => ArtifactClue[] | undefined {
  const turns = new Map<string, Clues>();
  const requests = new Map<string, string | null>();
  const boundaries = [
    ...(graph.gapLines ?? []),
    ...graph.ledger.requests.flatMap(({ compacted, firstLine }) =>
      compacted ? [firstLine] : []
    ),
  ].sort((a, b) => a - b);
  const frame = (node: Node, line: number) =>
    `${processAtLine(graph.ledger.threads, line)}:${node.turn}:${precedingBoundary(boundaries, line)}`;
  for (const node of graph.nodes) {
    const owner = frame(node, node.line);
    if (node.requestId) {
      const previous = requests.get(node.requestId);
      requests.set(
        node.requestId,
        previous === undefined || previous === owner ? owner : null
      );
    }
    const clues = turns.get(owner) ?? new Map();
    nodeClues(node, frame(node, node.resultLine ?? node.line) === owner, clues);
    turns.set(owner, clues);
  }
  for (const edge of cross) {
    const node = graph.nodes[edge.from.node];
    if (node && edge.artifact) {
      const clues = turns.get(frame(node, node.line));
      if (clues) {
        remember(clues, edge.artifact, edge.kind, node.line);
      }
    }
  }
  return (request) => {
    const owner = requests.get(request.ownerId ?? request.id);
    const clues = owner ? turns.get(owner) : undefined;
    return clues?.size
      ? [...clues.values()].sort((a, b) => a.line - b.line)
      : undefined;
  };
}

function nodeClues(node: Node, resultVisible: boolean, into: Clues): void {
  for (const artifact of node.evidence.artifacts) {
    remember(into, artifact, EdgeKind.IdReference, node.line);
  }
  if (node.target) {
    remember(into, node.target, EdgeKind.IdReference, node.line);
  }
  if (node.scope) {
    remember(into, node.scope, EdgeKind.TaskScope, node.line);
  }
  if (node.branch) {
    remember(into, node.branch, EdgeKind.PathScope, node.line);
  }
  if (resultVisible) {
    const result = node.resultLine ?? node.line;
    for (const artifact of node.produces.artifacts) {
      remember(into, artifact, EdgeKind.IdReference, result);
    }
    if (node.effect) {
      remember(into, node.effect, EdgeKind.Effect, result);
    }
  }
}

function remember(
  list: Clues,
  artifact: Artifact,
  kind: EdgeKind,
  line: number
): void {
  const key = artifactKey(artifact);
  const previous = list.get(key);
  if (!previous || line < previous.line) {
    list.set(key, { artifact, kind, line });
  }
}

function precedingBoundary(
  boundaries: readonly number[],
  line: number
): number {
  let from = 0;
  let through = boundaries.length;
  while (from < through) {
    const middle = from + Math.floor((through - from) / 2);
    if ((boundaries[middle] ?? Number.POSITIVE_INFINITY) <= line) {
      from = middle + 1;
    } else {
      through = middle;
    }
  }
  return from;
}
