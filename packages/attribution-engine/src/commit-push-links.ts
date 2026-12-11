import type { CaptureSpool } from "./corpus-spool.ts";
import { type Artifact, ArtifactKind } from "./evidence-terms.ts";
import type { CaptureGraph, Node } from "./graph-model.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import { type SegmentEvent, SegmentKind } from "./segment-events.ts";

type ScopePush = {
  branch: string;
  capture: number;
  line: number;
  repo?: string;
  worktree?: string;
  time?: number;
  publishedObject?: true;
};

export type ScopePushes = {
  pushes: readonly ScopePush[];
  pullHeads: ReadonlySet<string>;
};

export type CommitLinkCount = {
  sameCapture: number;
  crossCapture: number;
  proofRefs: number;
};

const linked = new WeakSet<Node | SegmentEvent>();

export function isPushLinked(item: Node | SegmentEvent): boolean {
  return linked.has(item);
}

export async function scopePushes(
  captures: readonly number[],
  spool: CaptureSpool
): Promise<ScopePushes | undefined> {
  if (!receiptFeatures.commitPushLink) {
    return;
  }
  const scopes: ScopePushes[] = [];
  for (const capture of captures) {
    scopes.push(capturePublicationEvidence(await spool.load(capture), capture));
  }
  return mergePublicationEvidence(scopes);
}

export function capturePublicationEvidence(
  graph: CaptureGraph,
  capture: number
): ScopePushes {
  return {
    pushes: capturePushes(graph, capture),
    pullHeads: new Set(captureHeads(graph)),
  };
}

export function mergePublicationEvidence(
  scopes: readonly ScopePushes[]
): ScopePushes {
  return {
    pushes: scopes.flatMap(({ pushes }) => pushes),
    pullHeads: new Set(scopes.flatMap(({ pullHeads }) => [...pullHeads])),
  };
}

export function linkCommits(
  graph: CaptureGraph,
  capture: number,
  scope: ScopePushes | undefined
): CommitLinkCount {
  const count: CommitLinkCount = {
    sameCapture: 0,
    crossCapture: 0,
    proofRefs: 0,
  };
  if (!scope) {
    return count;
  }
  const byLine = new Map(graph.nodes.map((node) => [node.line, node]));
  const mark = (
    item: Node | SegmentEvent,
    commit: Artifact,
    line: number,
    time: number | undefined
  ): Artifact | undefined => {
    const push = publishingPush(scope, commit, capture, line, time);
    if (!push) {
      if (publishingPush(scope, commit, capture, line, time, true)) {
        count.proofRefs += 1;
      }
      return undefined;
    }
    linked.add(item);
    count[push.capture === capture ? "sameCapture" : "crossCapture"] += 1;
    return { ...commit, repo: push.repo };
  };
  for (const node of graph.nodes) {
    const line = node.resultLine ?? node.line;
    const time = nodeTime(node);
    if (node.branchCommit) {
      node.branchCommit =
        mark(node, node.branchCommit, line, time) ?? node.branchCommit;
    } else if (node.commitEvidence && node.branch && !node.effect) {
      const publication = mark(node, node.branch, line, time);
      if (publication) {
        node.effect = publication;
      }
    }
  }
  for (const event of graph.segments ?? []) {
    linkSegmentCommit(event, byLine, mark);
  }
  return count;
}

function linkSegmentCommit(
  event: SegmentEvent,
  byLine: ReadonlyMap<number, Node>,
  mark: (
    item: SegmentEvent,
    commit: Artifact,
    line: number,
    time?: number
  ) => Artifact | undefined
): void {
  const [target] = event.targets;
  if (event.kind !== SegmentKind.BranchCommit || !target) {
    return;
  }
  const call = event.call === undefined ? undefined : byLine.get(event.call);
  const publication = mark(
    event,
    { kind: ArtifactKind.Branch, id: target, repo: event.branchRepository },
    event.line,
    call && nodeTime(call)
  );
  if (publication?.repo) {
    event.branchRepository = publication.repo;
  }
}

function publishingPush(
  { pushes, pullHeads }: ScopePushes,
  commit: Artifact,
  capture: number,
  line: number,
  time: number | undefined,
  keepProofRefs = false
): ScopePush | undefined {
  const candidates = pushes.filter(
    (push) =>
      push.branch === commit.id &&
      push.repo !== undefined &&
      (keepProofRefs || !push.publishedObject || pullHeads.has(push.branch)) &&
      (!commit.repo || commit.repo === push.repo)
  );
  if (!commit.repo && new Set(candidates.map(({ repo }) => repo)).size > 1) {
    return;
  }
  return candidates.find((push) =>
    push.capture === capture
      ? push.line >= line
      : time !== undefined && push.time !== undefined && push.time >= time
  );
}

function capturePushes(graph: CaptureGraph, capture: number): ScopePush[] {
  const pushes: ScopePush[] = [];
  const byLine = new Map(graph.nodes.map((node) => [node.line, node]));
  for (const node of graph.nodes) {
    if (node.branchPublication && !node.failed) {
      const repo = node.branch?.repo;
      pushes.push({
        branch: node.branchPublication,
        capture,
        line: node.resultLine ?? node.line,
        time: nodeTime(node),
        ...(repo && { repo }),
        ...(node.cwd && { worktree: node.cwd }),
        ...(node.publishedObject && { publishedObject: true }),
      });
    }
  }
  for (const event of graph.segments ?? []) {
    const [target] = event.targets;
    if (
      event.kind === SegmentKind.BranchPublication &&
      event.verified &&
      target
    ) {
      const call =
        event.call === undefined ? undefined : byLine.get(event.call);
      const repo = event.branchRepository;
      pushes.push({
        branch: target,
        capture,
        line: event.line,
        time: event.time ?? (call && nodeTime(call)),
        ...(repo && { repo }),
        ...(event.cwd && { worktree: event.cwd }),
      });
    }
  }
  return pushes;
}

function captureHeads(graph: CaptureGraph): string[] {
  return [
    ...graph.nodes.flatMap(({ pullHeads }) =>
      (pullHeads ?? []).map(({ branch }) => branch)
    ),
    ...(graph.segments ?? []).flatMap(({ kind, pullHead }) =>
      kind === SegmentKind.PullHead && pullHead ? [pullHead.branch] : []
    ),
  ];
}

function nodeTime(node: Node): number | undefined {
  const value = Date.parse(node.resultTime ?? node.time ?? "");
  return Number.isFinite(value) ? value : undefined;
}
