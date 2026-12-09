import { EffectVerdict } from "./effects.ts";
import { type Artifact, ArtifactKind, artifactKey } from "./evidence-terms.ts";
import {
  type CaptureGraph,
  type Node,
  NodeKind,
  Operation,
} from "./graph-model.ts";
import { type LedgerRequest, processAtLine } from "./ledger.ts";
import {
  Basis,
  type Decision,
  decided,
  Reason,
  Remainder,
  recipientKey,
} from "./recipient.ts";
import type { RequestWindow } from "./request-windows.ts";
import {
  isPrompt,
  SegmentKind as Kind,
  type SegmentEvent,
  segmentArtifact,
  segmentLowerBound,
  unique,
} from "./segment-events.ts";

type Witness = { target: Artifact; path?: string; callId?: string };

export const EvidenceHorizon = {
  PaidClose: "paid_close",
  CompletedCapture: "completed_capture",
} as const;
export type EvidenceHorizon =
  (typeof EvidenceHorizon)[keyof typeof EvidenceHorizon];

export class PaidWitnesses {
  private readonly graph: CaptureGraph;
  private readonly events: readonly SegmentEvent[];
  private readonly byCall = new Map<number, SegmentEvent[]>();
  private readonly boundaries: SegmentEvent[];
  private readonly prompts = new Map<number, SegmentEvent>();
  private readonly statusByTarget = new Map<string, SegmentEvent[]>();
  private readonly pullOrigins = new Map<string, SegmentEvent[]>();
  private readonly checkoutChanges = new Map<string, SegmentEvent[]>();

  constructor(graph: CaptureGraph) {
    this.graph = graph;
    this.events = graph.segments ?? [];
    this.boundaries = this.events.filter(boundary);
    for (const event of this.events) {
      if (outputKind.has(event.kind)) {
        const line = event.call ?? event.line;
        const entries = this.byCall.get(line) ?? [];
        entries.push(event);
        this.byCall.set(line, entries);
      }
      if (isPrompt(event)) {
        this.prompts.set(event.line, event);
      }
      const target = event.targets[0];
      if (event.cwd && checkoutFences.has(event.kind)) {
        rememberObservation(this.checkoutChanges, event.cwd, event);
      }
      if (event.cwd && target && pullPublications.has(event.kind)) {
        rememberObservation(
          this.pullOrigins,
          checkoutPullKey(event.cwd, target),
          event
        );
      }
      if (
        target &&
        event.kind === Kind.DocumentWrite &&
        event.detail === "status" &&
        event.verified
      ) {
        rememberObservation(this.statusByTarget, target, event);
      }
    }
  }

  complete(
    request: LedgerRequest,
    nodes: readonly Node[],
    window: RequestWindow,
    horizon: EvidenceHorizon
  ): Decision[] | undefined {
    const files = new Map<string, string>();
    const subjects = new Map<string, Artifact>();
    let preamble = false;
    for (const node of nodes) {
      const events = this.byCall.get(node.line) ?? [];
      if (
        !(files.size || subjects.size || preamble) &&
        node.kind === NodeKind.Answer &&
        events.filter(({ kind }) => kind === Kind.WritePreamble).length === 1
      ) {
        preamble = true;
        continue;
      }
      const proof = this.outputWitness(node, request, window, horizon);
      if (
        !proof ||
        (proof.callId === undefined && !singleCallAt(nodes, node.line)) ||
        !rememberWitness(proof, subjects, files)
      ) {
        return;
      }
    }
    if (preamble && (subjects.size || files.size < 2)) {
      return;
    }
    if (subjects.size === 1 && !files.size) {
      return [...subjects.values()].map((artifact) =>
        decided(artifact, Basis.Trace, Reason.CompleteWitness)
      );
    }
    if (!subjects.size && files.size) {
      return decisions([...files.keys()], Reason.CompleteWitness);
    }
  }

  fallback(
    request: LedgerRequest,
    nodes: readonly Node[],
    window: RequestWindow
  ): Decision[] | undefined {
    const votes: SegmentEvent[] = [];
    const fence =
      this.boundaries[segmentLowerBound(this.boundaries, window.close + 1) - 1];
    const start = Math.max(window.first, fence?.line ?? 0);
    for (
      let i = segmentLowerBound(this.events, start);
      i < this.events.length;
      i += 1
    ) {
      const event = this.events[i];
      if (!event || event.line > window.close) {
        break;
      }
      if (this.paidAction(event, request, nodes, window)) {
        votes.push(event);
      }
    }
    const best = votes
      .sort((a, b) => rank(b.kind) - rank(a.kind) || b.line - a.line)
      .at(0);
    if (best) {
      const simultaneous = votes.filter(
        (event) =>
          rank(event.kind) === rank(best.kind) && event.line === best.line
      );
      return decisions(
        [...new Set(simultaneous.flatMap(({ targets }) => targets))],
        Reason.PaidAction
      );
    }
  }

  private outputWitness(
    node: Node,
    request: LedgerRequest,
    window: RequestWindow,
    horizon: EvidenceHorizon
  ): Witness | undefined {
    if (
      node.kind !== NodeKind.Call ||
      node.failed ||
      node.effectVerdict === EffectVerdict.Conflict
    ) {
      return;
    }
    const matches = this.boundResults(
      node,
      request,
      window,
      horizon,
      completeKinds
    );
    const event = unique(matches);
    if (event?.targets.length !== 1) {
      return;
    }
    const target = event.targets[0];
    if (target && this.authorizesOutput(event, node, request, target)) {
      const artifact =
        event.kind === Kind.BranchReview
          ? ({ kind: ArtifactKind.Branch, id: target } as const)
          : segmentArtifact(target);
      return { target: artifact, path: event.proofPath, callId: event.callId };
    }
  }

  boundResults(
    node: Node,
    request: LedgerRequest,
    window: RequestWindow,
    horizon: EvidenceHorizon,
    kinds: ReadonlySet<Kind>
  ): SegmentEvent[] {
    const events = this.byCall.get(node.line) ?? [];
    return events.filter(
      (event) =>
        kinds.has(event.kind) &&
        this.bindsResult(event, node, request, window, horizon)
    );
  }

  prompt(line?: number): SegmentEvent | undefined {
    return this.prompts.get(line ?? 0);
  }

  phaseAt(line: number): SegmentEvent | undefined {
    const event =
      this.boundaries[segmentLowerBound(this.boundaries, line + 1) - 1];
    return event && isPrompt(event) ? event : undefined;
  }

  phaseEndsBetween(start: number, end: number): boolean {
    return this.brokenBetween(start, end, boundary);
  }

  crossesCaptureBoundary(start: number, end: number): boolean {
    return this.brokenBetween(start, end, hardBoundary);
  }

  private authorizesOutput(
    event: SegmentEvent,
    node: Node,
    request: LedgerRequest,
    target: string
  ): boolean {
    switch (event.kind) {
      case Kind.SavedFile:
        return Boolean(event.proofPath);
      case Kind.BranchReview:
        return (
          event.reviewOrigin !== undefined &&
          this.owns(request.process, event.reviewOrigin) &&
          !this.crossesCaptureBoundary(event.reviewOrigin, event.line)
        );
      case Kind.PullCreate:
      case Kind.PullMutate:
        return sameTarget(node.effect, target);
      case Kind.PullRead:
        return (
          node.operation === Operation.Review ||
          this.prompts.get(event.callTurn ?? 0)?.targets.includes(target) ===
            true ||
          this.hasOwnedPublication(event, target, request.process)
        );
      case Kind.DocumentWrite:
      case Kind.DocumentCreate:
        return sameTarget(node.effect, target);
      case Kind.PaidStatusRead:
        return this.hasOwnedStatus(target, node.line, request.process);
      default:
        return false;
    }
  }

  private hasOwnedPublication(
    event: SegmentEvent,
    target: string,
    process: number
  ): boolean {
    const { call, cwd } = event;
    if (!(call !== undefined && cwd)) {
      return false;
    }
    const publications =
      this.pullOrigins.get(checkoutPullKey(cwd, target)) ?? [];
    const publication = publications[segmentLowerBound(publications, call) - 1];
    if (!(publication && this.owns(process, publication.line))) {
      return false;
    }
    const changes = this.checkoutChanges.get(cwd) ?? [];
    const next = changes[segmentLowerBound(changes, publication.line + 1)];
    return (
      (!next || next.line > event.line) &&
      !this.crossesCaptureBoundary(publication.line, event.line)
    );
  }

  private hasOwnedStatus(
    target: string,
    line: number,
    process: number
  ): boolean {
    const entries = this.statusByTarget.get(target) ?? [];
    const prior = entries[segmentLowerBound(entries, line) - 1];
    return Boolean(
      prior &&
        line - prior.line <= statusWindow &&
        this.owns(process, prior.line) &&
        !this.brokenBetween(prior.line, line, hardBoundary)
    );
  }

  private bindsResult(
    event: SegmentEvent,
    node: Node,
    request: LedgerRequest,
    window: RequestWindow,
    horizon: EvidenceHorizon
  ): boolean {
    if (
      event.call !== node.line ||
      node.resultLine !== event.line ||
      (event.callId !== undefined && event.callId !== node.stepId) ||
      event.line < node.line ||
      (event.line === node.line &&
        !(event.verified && event.callId && event.callId === node.stepId)) ||
      !this.owns(request.process, node.line) ||
      !this.owns(request.process, event.line) ||
      this.brokenBetween(node.line, event.line, boundary)
    ) {
      return false;
    }
    return (
      event.line <= window.close || horizon === EvidenceHorizon.CompletedCapture
    );
  }

  private paidAction(
    event: SegmentEvent,
    request: LedgerRequest,
    nodes: readonly Node[],
    window: RequestWindow
  ): boolean {
    const call = event.call ?? event.line;
    if (
      !(
        rank(event.kind) &&
        event.targets.length &&
        this.owns(request.process, event.line) &&
        this.owns(request.process, call)
      ) ||
      this.brokenBetween(call, event.line, boundary)
    ) {
      return false;
    }
    if (event.kind === Kind.DocumentRead && !event.verified) {
      return false;
    }
    if (
      event.kind === Kind.PaidStatusRead &&
      !event.targets.every((target) =>
        this.hasOwnedStatus(target, call, request.process)
      )
    ) {
      return false;
    }
    if (event.kind === Kind.PaidReport) {
      const prompt = this.prompts.get(event.callTurn ?? 0);
      const target = event.targets[0] ?? "";
      return Boolean(
        (event.verified ||
          prompt?.targets.includes(target) ||
          prompt?.hints?.includes(target)) &&
          nodes.some(
            (node) => node.line === event.line && node.kind === NodeKind.Answer
          )
      );
    }
    const local = nodes.filter(
      ({ line, kind }) => line === call && kind === NodeKind.Call
    );
    if (local.length > 1 || local.some(({ failed }) => failed)) {
      return false;
    }
    if (call >= window.first || local.length === 1) {
      return true;
    }
    return (
      event.call !== undefined && event.line > call && rank(event.kind) >= 4
    );
  }

  owns(process: number, line: number): boolean {
    return processAtLine(this.graph.ledger.threads, line) === process;
  }

  private brokenBetween(
    start: number,
    end: number,
    matches: (event: SegmentEvent) => boolean
  ): boolean {
    for (
      let i = segmentLowerBound(this.boundaries, start + 1);
      i < this.boundaries.length;
      i += 1
    ) {
      const event = this.boundaries[i];
      if (!event || event.line > end) {
        return false;
      }
      if (matches(event)) {
        return true;
      }
    }
    return false;
  }
}

export function acceptsCompleteWitness(picks: readonly Decision[]): boolean {
  const names = new Set<string>();
  for (const { basis, reason, recipient } of picks) {
    if ("id" in recipient) {
      names.add(recipientKey(recipient));
      if (names.size > 1 || !replaceableBasis.has(basis)) {
        return false;
      }
    } else if (
      recipient.kind !== Remainder.Unknown ||
      !replaceableUnknown.has(reason)
    ) {
      return false;
    }
  }
  return true;
}

export function acceptsPaidAction(picks: readonly Decision[]): boolean {
  return picks.every(
    ({ recipient, reason }) =>
      recipient.kind === Remainder.Unknown && reason === Reason.MissingEvidence
  );
}

export function singleCallAt(nodes: readonly Node[], line: number): boolean {
  return (
    nodes.filter((node) => node.line === line && node.kind === NodeKind.Call)
      .length === 1
  );
}

function sameTarget(artifact: Node["effect"], target: string): boolean {
  return Boolean(
    artifact && artifactKey(artifact) === artifactKey(segmentArtifact(target))
  );
}

function checkoutPullKey(cwd: string, target: string): string {
  return JSON.stringify([cwd, target]);
}

function rememberObservation(
  observations: Map<string, SegmentEvent[]>,
  key: string,
  event: SegmentEvent
): void {
  const entries = observations.get(key) ?? [];
  entries.push(event);
  observations.set(key, entries);
}

function rememberWitness(
  proof: Witness,
  subjects: Map<string, Artifact>,
  files: Map<string, string>
): boolean {
  const { target, path } = proof;
  if (path) {
    const previous = files.get(target.id);
    if (previous && previous !== path) {
      return false;
    }
    files.set(target.id, path);
  } else {
    subjects.set(artifactKey(target), target);
  }
  return true;
}

function decisions(targets: readonly string[], reason: Reason): Decision[] {
  return targets.map((target) =>
    decided(segmentArtifact(target), Basis.Trace, reason)
  );
}

function rank(kind: Kind): number {
  return actionRank.get(kind) ?? 0;
}

function hardBoundary(event: SegmentEvent): boolean {
  return event.kind === Kind.NativeStart || event.kind === Kind.Gap;
}

function boundary(event: SegmentEvent): boolean {
  return hardBoundary(event) || isPrompt(event);
}

const statusWindow = 4000;
const checkoutFences = new Set<Kind>([
  Kind.Checkout,
  Kind.CheckoutIntent,
  Kind.BranchSwitch,
]);
const pullPublications = new Set<Kind>([Kind.PullCreate, Kind.PullCheckout]);
const replaceableBasis = new Set<Basis>([
  Basis.Segment,
  Basis.Scope,
  Basis.Request,
]);
const replaceableUnknown = new Set<Reason>([
  Reason.MissingEvidence,
  Reason.UnverifiedEffect,
]);
const completeKinds = new Set<Kind>([
  Kind.SavedFile,
  Kind.BranchReview,
  Kind.PullCreate,
  Kind.PullMutate,
  Kind.PullRead,
  Kind.DocumentCreate,
  Kind.DocumentWrite,
  Kind.PaidStatusRead,
]);
const actionRank = new Map<Kind, number>([
  [Kind.SavedFile, 5],
  [Kind.PaidRead, 4],
  [Kind.PaidStatusRead, 4],
  [Kind.PullRead, 4],
  [Kind.DocumentRead, 4],
  [Kind.DocumentWriteIntent, 3],
  [Kind.PullMutateIntent, 3],
  [Kind.PaidReport, 2],
]);
const outputKind = new Set<Kind>([
  ...completeKinds,
  ...actionRank.keys(),
  Kind.WritePreamble,
]);
