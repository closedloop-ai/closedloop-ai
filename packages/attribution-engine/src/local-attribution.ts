import { paidBranchCommit } from "./branch-writes.ts";
import type { CrossEdge } from "./cross-session.ts";
import { EffectVerdict } from "./effects.ts";
import { type Artifact, ArtifactKind, artifactKey } from "./evidence-terms.ts";
import {
  type CaptureGraph,
  type Edge,
  EdgeKind,
  type Node,
  NodeKind,
  Operation,
} from "./graph-model.ts";
import {
  Basis,
  type Decision,
  decided,
  Reason,
  Remainder,
  unknown,
} from "./recipient.ts";
import { Detector } from "./rules/detectors.ts";
import { type ConsumerUse, weightConsumers } from "./rules/disputed.ts";

export type LocalAttribution = Map<number, readonly Decision[]>;

export function localAttribution(
  graph: CaptureGraph,
  crossEdges: readonly CrossEdge[] = []
): LocalAttribution {
  const decisions: LocalAttribution = new Map();
  const successors = edgesBySource(graph.edges);
  const remote = remoteEffects(crossEdges);
  for (let i = graph.nodes.length - 1; i >= 0; i -= 1) {
    const node = graph.nodes[i];
    if (!node || node.kind === NodeKind.Prompt) {
      continue;
    }
    decisions.set(
      node.index,
      decide(
        node,
        graph.nodes,
        successors.get(node.index) ?? [],
        decisions,
        remote.get(node.index) ?? []
      )
    );
  }
  return decisions;
}

function decide(
  node: Node,
  nodes: readonly Node[],
  links: readonly Edge[],
  decisions: LocalAttribution,
  remote: readonly Artifact[]
): Decision[] {
  if (node.effectVerdict === EffectVerdict.Conflict) {
    return [unknown(Reason.Conflict)];
  }
  if (node.effect) {
    return [decided(node.effect, Basis.Effect, Reason.ConfirmedEffect)];
  }
  if (
    node.threadRefs?.length &&
    (node.operation === Operation.Status || node.operation === Operation.Wait)
  ) {
    return [unknown(Reason.MissingLaunch)];
  }
  const branchWrite = paidBranchCommit(node);
  if (branchWrite) {
    return [decided(branchWrite, Basis.Effect, Reason.ConfirmedEffect)];
  }
  const used = observedConsumers(node, nodes, links, decisions);
  if (used.length) {
    return consumerDecisions(used);
  }
  if (
    node.pullTargets?.length &&
    !node.failed &&
    node.resultLine !== undefined &&
    node.operation === Operation.Lookup
  ) {
    return node.pullTargets.map((target) =>
      decided(target, Basis.Scope, Reason.ExactObject)
    );
  }
  const base = checkedPurpose(node);
  if (base) {
    return [base];
  }
  if (remote.length) {
    return distribute(
      remote.map((artifact) => ({ artifact, proved: true })),
      Basis.Trace
    );
  }
  if (
    node.operation === Operation.Mutate &&
    node.effectVerdict === EffectVerdict.Unverified &&
    !node.branchCommit
  ) {
    return [unknown(Reason.UnverifiedEffect)];
  }
  if (
    node.operation === Operation.Launch ||
    node.operation === Operation.Wait
  ) {
    return [unknown(Reason.MissingLaunch)];
  }
  if (node.localPurpose) {
    return [
      decided({ kind: Remainder.Other }, Basis.Remainder, Reason.NoArtifact),
    ];
  }
  const readTarget = links.find(
    ({ detector }) => detector === Detector.SettledReadUse
  );
  const saved = readTarget ? nodes[readTarget.to]?.effect : undefined;
  if (saved) {
    return [decided(saved, Basis.Trace, Reason.TracedUse)];
  }
  return [unknown()];
}

function checkedPurpose(node: Node): Decision | undefined {
  if (node.failed || node.effectVerdict === EffectVerdict.Unverified) {
    return;
  }
  const op = node.operation;
  if (
    node.target &&
    node.resultLine !== undefined &&
    (op === Operation.Lookup ||
      op === Operation.Review ||
      op === Operation.Status)
  ) {
    return decided(node.target, Basis.Scope, Reason.ExactObject);
  }
  if (
    node.branch &&
    (op === Operation.Edit || op === Operation.Shell) &&
    node.scope?.kind !== ArtifactKind.Document
  ) {
    return decided(node.branch, Basis.Scope, Reason.Worktree);
  }
  if (node.scope && op !== Operation.Launch && op !== Operation.Wait) {
    return decided(node.scope, Basis.Scope, Reason.ExplicitTask);
  }
}

function observedConsumers(
  source: Node,
  nodes: readonly Node[],
  links: readonly Edge[],
  decisions: LocalAttribution
): Consumer[] {
  const seen = new Map<string, Consumer>();
  for (const edge of links) {
    const sink = nodes[edge.to];
    if (
      !sink ||
      sink.failed ||
      sink.kind === NodeKind.Prompt ||
      edge.kind === EdgeKind.IdReference ||
      edge.detector === Detector.SettledReadUse
    ) {
      continue;
    }
    if (
      sink.effect &&
      (edge.kind === EdgeKind.File ||
        edge.weight > 1 ||
        source.turn === sink.turn)
    ) {
      const relativeUse =
        source.operation === Operation.Read && edge.kind === EdgeKind.Name
          ? edge.weight
          : undefined;
      rememberConsumer(seen, sink.effect, true, relativeUse);
    }
    if (
      edge.kind === EdgeKind.File &&
      source.turn === sink.turn &&
      sink.operation === Operation.Edit
    ) {
      addUsedDecisions(seen, decisions.get(edge.to) ?? []);
    }
  }
  return [...seen.values()];
}

function distribute(
  consumers: readonly ConsumerUse[],
  basis: Basis
): Decision[] {
  const unique = new Map(
    consumers.map((use) => [artifactKey(use.artifact), use])
  );
  const mix = weightConsumers([...unique.values()]);
  return mix.length
    ? mix.map(({ artifact, weight }) => ({
        ...decided(artifact, basis, Reason.TracedUse),
        weight,
      }))
    : [unknown(Reason.UnmeasuredWeights)];
}

function requireArtifact(decision: Decision): Artifact | undefined {
  const { recipient } = decision;
  return "id" in recipient ? recipient : undefined;
}

function edgesBySource(edges: readonly Edge[]): Map<number, Edge[]> {
  const grouped = new Map<number, Edge[]>();
  for (const edge of edges) {
    const group = grouped.get(edge.from) ?? [];
    group.push(edge);
    grouped.set(edge.from, group);
  }
  return grouped;
}

function remoteEffects(edges: readonly CrossEdge[]): Map<number, Artifact[]> {
  const result = new Map<number, Artifact[]>();
  for (const { kind, from, artifact } of edges) {
    if (kind === EdgeKind.Fingerprint && artifact) {
      const group = result.get(from.node) ?? [];
      group.push(artifact);
      result.set(from.node, group);
    }
  }
  return result;
}

function addUsedDecisions(
  seen: Map<string, Consumer>,
  decisions: readonly Decision[]
): void {
  for (const decision of decisions) {
    if (decision.basis === Basis.Effect || decision.basis === Basis.Scope) {
      const artifact = requireArtifact(decision);
      if (artifact) {
        rememberConsumer(seen, artifact, decision.basis === Basis.Effect);
      }
    }
  }
}

type Consumer = { artifact: Artifact; confirmed: boolean; weight?: number };

function rememberConsumer(
  seen: Map<string, Consumer>,
  artifact: Artifact,
  confirmed: boolean,
  weight?: number
): void {
  const key = artifactKey(artifact);
  const previous = seen.get(key);
  if (confirmed || !previous) {
    const known = Math.max(previous?.weight ?? 0, weight ?? 0);
    seen.set(key, { artifact, confirmed, weight: known || undefined });
  }
}

function consumerDecisions(used: readonly Consumer[]): Decision[] {
  const inferred = new Set(
    used
      .filter(({ confirmed }) => !confirmed)
      .map(({ artifact }) => artifactKey(artifact))
  );
  return distribute(
    used.map(({ artifact, weight }) => ({ artifact, proved: true, weight })),
    Basis.Use
  ).map((decision) => {
    const artifact = requireArtifact(decision);
    return artifact && inferred.has(artifactKey(artifact))
      ? { ...decision, scopeFallback: true }
      : decision;
  });
}
