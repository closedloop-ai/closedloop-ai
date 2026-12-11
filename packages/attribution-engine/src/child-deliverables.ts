import { EffectVerdict } from "./effects.ts";
import { artifactKey } from "./evidence-terms.ts";
import {
  type CaptureGraph,
  type Node,
  NodeKind,
  Operation,
} from "./graph-model.ts";
import type { LedgerRequest } from "./ledger.ts";
import {
  acceptsCompleteWitness,
  EvidenceHorizon,
  type PaidWitnesses,
  singleCallAt,
} from "./paid-witnesses.ts";
import { Basis, type Decision, decided, Reason } from "./recipient.ts";
import type { RequestWindow } from "./request-windows.ts";
import {
  issueTarget,
  SegmentKind as Kind,
  type SegmentEvent,
  segmentArtifact,
  segmentLowerBound,
  unique,
} from "./segment-events.ts";

export class ChildDeliverables {
  private readonly witnesses: PaidWitnesses;
  private readonly changesByTarget = new Map<string, SegmentEvent[]>();
  private readonly phaseOutputs = new Map<number, SegmentEvent[]>();
  private readonly ownedEffects = new Set<string>();

  constructor(graph: CaptureGraph, witnesses: PaidWitnesses) {
    this.witnesses = witnesses;
    for (const node of graph.nodes) {
      if (node.effect && !node.failed && node.resultLine !== undefined) {
        this.ownedEffects.add(
          effectKey(node.line, node.resultLine, node.effect)
        );
      }
    }
    for (const event of graph.segments ?? []) {
      const target = event.targets[0];
      if (!target) {
        continue;
      }
      const planChange = this.isPlanChange(event, target);
      if (planChange) {
        const entries = this.changesByTarget.get(target) ?? [];
        entries.push(event);
        this.changesByTarget.set(target, entries);
      }
      if (
        event.callTurn !== undefined &&
        ((planChange && event.detail !== "status") ||
          (event.kind === Kind.SavedFile && event.proofPath))
      ) {
        const entries = this.phaseOutputs.get(event.callTurn) ?? [];
        entries.push(event);
        this.phaseOutputs.set(event.callTurn, entries);
      }
    }
  }

  child(
    request: LedgerRequest,
    nodes: readonly Node[],
    window: RequestWindow,
    horizon: EvidenceHorizon
  ): Decision[] | undefined {
    const targets = new Set<string>();
    for (const node of nodes) {
      if (
        node.kind !== NodeKind.Call ||
        node.failed ||
        node.effectVerdict === EffectVerdict.Conflict
      ) {
        continue;
      }
      const events = this.witnesses.boundResults(
        node,
        request,
        window,
        horizon,
        childKinds
      );
      for (const event of events) {
        const target = event.targets[0];
        if (
          target &&
          event.targets.length === 1 &&
          (event.callId !== undefined || singleCallAt(nodes, node.line)) &&
          this.childSubject(event, node, target, request.process)
        ) {
          targets.add(target);
        }
      }
    }
    const target =
      targets.size > 0
        ? unique(targets)
        : this.commissionedOutput(request, nodes, window, horizon);
    if (target) {
      return [
        decided(segmentArtifact(target), Basis.Trace, Reason.ChildDeliverable),
      ];
    }
  }

  private commissionedOutput(
    request: LedgerRequest,
    nodes: readonly Node[],
    window: RequestWindow,
    horizon: EvidenceHorizon
  ): string | undefined {
    const phase = this.witnesses.phaseAt(window.close);
    if (
      !(
        phase &&
        this.witnesses.owns(request.process, phase.line) &&
        nodes.some((node) => node.line >= phase.line && !node.failed)
      )
    ) {
      return;
    }
    const target = unique(phase.commissioned ?? []);
    if (!target) {
      return;
    }
    const candidates = (this.phaseOutputs.get(phase.line) ?? []).filter(
      (event) =>
        event.call !== undefined &&
        this.witnesses.owns(request.process, event.line) &&
        !this.witnesses.phaseEndsBetween(phase.line, event.line) &&
        (horizon === EvidenceHorizon.CompletedCapture ||
          event.line <= window.close)
    );
    const proved = unique(candidates.flatMap(({ targets }) => targets));
    const paths = new Set(
      candidates.flatMap(({ proofPath }) => (proofPath ? [proofPath] : []))
    );
    return proved === target && paths.size <= 1 ? proved : undefined;
  }

  private childSubject(
    event: SegmentEvent,
    node: Node,
    target: string,
    process: number
  ): boolean {
    if (event.kind === Kind.PullRead) {
      return (
        node.operation === Operation.Review ||
        (event.detail === "review" &&
          this.witnesses.prompt(event.callTurn)?.targets.includes(target) ===
            true)
      );
    }
    if (event.kind === Kind.DocumentRead && event.verified) {
      return this.readsOwnDeliverable(event, target, process);
    }
    if (event.kind === Kind.SavedFile) {
      return Boolean(
        event.proofPath &&
          this.witnesses.prompt(event.callTurn)?.commissioned?.includes(target)
      );
    }
    return this.isPlanChange(event, target);
  }

  private readsOwnDeliverable(
    event: SegmentEvent,
    target: string,
    process: number
  ): boolean {
    const call = event.call ?? event.line;
    const history = this.changesByTarget.get(target) ?? [];
    const prior = history[segmentLowerBound(history, call) - 1];
    if (
      !(prior && this.witnesses.owns(process, prior.line)) ||
      this.witnesses.crossesCaptureBoundary(prior.line, call)
    ) {
      return false;
    }
    if (prior.callTurn === event.callTurn) {
      return true;
    }
    const phase = this.witnesses.prompt(event.callTurn);
    const original = this.witnesses.prompt(prior.callTurn);
    const issue = issueTarget(original?.targets ?? []);
    return Boolean(
      phase &&
        (phase.targets.includes(target) ||
          (issue &&
            issueTarget(phase.targets) === issue &&
            !phase.targets.some((name) => isCompetingOutput(name, target))))
    );
  }

  private isPlanChange(event: SegmentEvent, target: string): boolean {
    if (!target.startsWith("PLN-") || event.call === undefined) {
      return false;
    }
    return (
      (event.kind === Kind.DocumentCreate && event.verified === true) ||
      (event.kind === Kind.DocumentWrite &&
        (event.detail !== "status" || event.verified === true) &&
        this.ownedEffects.has(
          effectKey(event.call, event.line, segmentArtifact(target))
        ))
    );
  }
}

export function acceptsChildWitness(
  picks: readonly Decision[],
  nodes: readonly Node[]
): boolean {
  if (
    nodes.some(
      ({ operation, threadRefs }) =>
        operation === Operation.Launch ||
        operation === Operation.Wait ||
        (operation === Operation.Status && threadRefs?.length)
    )
  ) {
    return false;
  }
  return acceptsCompleteWitness(picks);
}

function effectKey(
  callLine: number,
  resultLine: number,
  artifact: NonNullable<Node["effect"]>
): string {
  return JSON.stringify([callLine, resultLine, artifactKey(artifact)]);
}

function isCompetingOutput(name: string, target: string): boolean {
  return name !== target && (name.startsWith("PLN-") || name.includes("#"));
}

const childKinds = new Set<Kind>([
  Kind.PullRead,
  Kind.DocumentRead,
  Kind.DocumentCreate,
  Kind.DocumentWrite,
  Kind.SavedFile,
]);
