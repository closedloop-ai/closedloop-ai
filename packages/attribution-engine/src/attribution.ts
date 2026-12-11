import type { AwaitedChild } from "./awaited-writes.ts";
import {
  acceptsChildWitness,
  ChildDeliverables,
} from "./child-deliverables.ts";
import type { CrossEdge } from "./cross-session.ts";
import { EffectVerdict } from "./effects.ts";
import { type Artifact, artifactKey } from "./evidence-terms.ts";
import type { ExternalWrite } from "./external-writes.ts";
import { type FamilyBranch, familyPaid } from "./family-branch.ts";
import {
  type CaptureGraph,
  type Node,
  NodeKind,
  Operation,
} from "./graph-model.ts";
import type { HandbackEvidence } from "./handback-evidence.ts";
import type { LinkMix } from "./launch-routing.ts";
import { type LedgerRequest, processAtLine } from "./ledger.ts";
import { mergeUnits, splitWhole, tokenKinds } from "./ledger-math.ts";
import {
  type LocalAttribution,
  localAttribution,
} from "./local-attribution.ts";
import type { Units } from "./model.ts";
import {
  acceptsCompleteWitness,
  acceptsPaidAction,
  EvidenceHorizon,
  PaidWitnesses,
} from "./paid-witnesses.ts";
import { pullHeadIndex } from "./pull-head.ts";
import {
  type Allocation,
  artifactRecipient,
  Basis,
  type Decision,
  decided,
  paidRecipient,
  Reason,
  Remainder,
  recipientKey,
  unknown,
} from "./recipient.ts";
import { firstRecipientAppearance } from "./recipient-order.ts";
import type { ConsumedReport } from "./report-write-context.ts";
import { type RequestWindow, requestWindows } from "./request-windows.ts";
import { cardAdmission } from "./rules/disputed.ts";
import {
  type SegmentEvent,
  SegmentKind,
  segmentArtifact,
} from "./segment-events.ts";
import {
  assignUsage,
  type DailyUnits,
  mergeUsage,
  reconcileUsage,
  totalsByDay,
  UsageKind,
} from "./usage-breakdown.ts";
import { segmentTargets } from "./working-segments.ts";
import { type TaskShare, WrittenTasks } from "./written-tasks.ts";

export type RequestAttribution = {
  allocations: Allocation[];
  request: LedgerRequest;
  rebuildAllocations?: Allocation[];
};

export type EngineResult = {
  rows: RequestAttribution[];
  dailyTotals: DailyUnits[];
  totals: Units;
};

export type AttributionOptions = {
  awaited?: readonly AwaitedChild[];
  familyBranch?: FamilyBranch;
  externalWrites?: readonly ExternalWrite[];
  child?: ReadonlyMap<number, readonly Decision[]>;
  confirmedChildProcesses?: ReadonlySet<number>;
  guardedChildAssignments?: ReadonlyMap<number, string | undefined>;
  crossEdges?: readonly CrossEdge[];
  launch?: ReadonlyMap<number, readonly Decision[]>;
  segmentSeed?: SegmentEvent;
  ownedSetupWrites?: readonly Decision[];
  witnessHorizon?: EvidenceHorizon;
};

export type CaptureSummary = HandbackEvidence & {
  processMix: [number, LinkMix][];
  parentUse: [number, LinkMix][];
  consumedReports: readonly ConsumedReport[];
  launchFollowers: [number, number][];
  followerTargets: [number, readonly string[]][];
  launchRosters: [number, readonly string[] | null][];
  threadIds: string[];
  agentLaunchTurns: ReadonlyMap<number, number>;
  agentAssignments: ReadonlyMap<number, ReadonlyMap<string, string>>;
  uncertainWrites: [node: number, process: number][];
  unsettledContexts: ReadonlyMap<number, { turn: number; target?: Artifact }>;
};

export function attribute(
  graph: CaptureGraph,
  options: AttributionOptions = {}
): EngineResult {
  const local = localAttribution(graph, options.crossEdges);
  const grouped = itemsByRequest(graph.nodes);
  const tasks = new WrittenTasks(
    graph,
    options.awaited,
    options.externalWrites
  );
  const heads = pullHeadIndex(
    graph.nodes.flatMap(({ pullHeads }) => pullHeads ?? [])
  );
  const rank = firstRecipientAppearance(graph, heads);
  const rows: RequestAttribution[] = [];
  const tape = graph.segments ?? [];
  const windows = requestWindows(graph);
  const segments = windows.length
    ? segmentTargets(tape, windows, options.segmentSeed)
    : undefined;
  const witnesses = tape.length ? new PaidWitnesses(graph) : undefined;
  const horizon = options.witnessHorizon ?? EvidenceHorizon.CompletedCapture;
  const allocate = sessionAllocator(
    graph,
    tasks,
    horizon,
    rank,
    options.ownedSetupWrites
  );
  const child =
    witnesses && options.confirmedChildProcesses?.size
      ? new ChildDeliverables(graph, witnesses)
      : undefined;
  for (const [index, request] of graph.ledger.requests.entries()) {
    const nodes = grouped.get(request.ownerId ?? request.id) ?? [];
    const segment = segments?.get(request.id);
    const window = windows[index];
    const incoming = witnessedChild(options, request.process);
    const units = taskEvidence(nodes, local, options, request.process, segment);
    const supported =
      window && witnesses && units.length === 1
        ? witnessSlots(witnesses, {
            request,
            nodes,
            window,
            slots: units[0]?.slots ?? [],
            segment,
            child: incoming ? child : undefined,
            guarded:
              options.guardedChildAssignments?.has(request.process) === true,
            horizon,
          })
        : undefined;
    const shares = units.map(({ node, slots }, index) =>
      taskShare(
        node,
        supported && index === 0 ? supported : slots,
        options,
        horizon,
        incoming
      )
    );
    rows.push(
      allocate(
        request,
        familyPaid(
          tasks.settle(shares, request, horizon),
          options.familyBranch,
          request.time
        ).map((proof) => ({ proof }))
      )
    );
  }
  return {
    rows,
    totals: { ...graph.ledger.totals },
    dailyTotals: totalsByDay(rows),
  };
}

export function summarizeCapture(
  graph: CaptureGraph,
  crossEdges?: readonly CrossEdge[]
): CaptureSummary {
  const local = localAttribution(graph, crossEdges);
  const processes = new Map<number, LinkMix>();
  const tasks = new WrittenTasks(graph);
  const parentUse: CaptureSummary["parentUse"] = [];
  const launchFollowers: CaptureSummary["launchFollowers"] = [];
  const launchRosters: CaptureSummary["launchRosters"] = [];
  const uncertainWrites: CaptureSummary["uncertainWrites"] = [];
  const launches = new Map<string, number | null>();
  const unsettledContexts = new Map<
    number,
    { turn: number; target?: Artifact }
  >();
  for (const line of graph.gapLines ?? []) {
    const process = processAtLine(graph.ledger.threads, line);
    processes.set(process, { known: false, items: [] });
  }
  for (const node of graph.nodes) {
    const process = processAtLine(graph.ledger.threads, node.line);
    const mix = processes.get(process) ?? { known: true, items: [] };
    if (uncertainWrite(node)) {
      uncertainWrites.push([node.index, process]);
      unsettledContexts.set(node.index, {
        turn: node.turn,
        target: node.target,
      });
      mix.known = false;
    }
    processes.set(process, mix);
    if (node.operation === Operation.Launch) {
      if (node.launchRoster !== undefined) {
        launchRosters.push([node.index, node.launchRoster]);
      }
      parentUse.push([node.index, launchUse(node, local)]);
      registerLaunch(node, launches);
    } else {
      recordFollower(node, launches, launchFollowers);
    }
  }
  for (const [process, writes] of tasks.processWrites()) {
    const mix = processes.get(process) ?? { known: true, items: [] };
    for (const write of writes) {
      addArtifact(mix, write);
    }
    processes.set(process, mix);
  }
  return {
    processMix: [...processes],
    consumedReports: tasks.reports,
    parentUse,
    launchFollowers,
    followerTargets: launchRosters.length
      ? launchFollowers.map(([node]) => [
          node,
          graph.nodes[node]?.threadRefs ?? [],
        ])
      : [],
    launchRosters,
    threadIds: graph.ledger.threads.map(({ id }) => id),
    ...agentLaunchFacts(graph),
    uncertainWrites,
    unsettledContexts,
    finalReplies: graph.handbacks?.finalReplies ?? [],
    handbackUse: graph.handbacks?.handbackUse ?? [],
    launchPrompts: graph.handbacks?.launchPrompts,
    promptUse: graph.handbacks?.promptUse,
  };
}

export function allocationTotals(rows: readonly RequestAttribution[]): Units {
  const total: Units = {};
  for (const { allocations } of rows) {
    for (const { units } of allocations) {
      mergeUnits(total, units);
    }
  }
  return total;
}

function agentLaunchFacts(
  graph: CaptureGraph
): Pick<CaptureSummary, "agentLaunchTurns" | "agentAssignments"> {
  const agents = graph.nodes.filter(
    (node) =>
      node.operation === Operation.Launch &&
      node.tool?.toLowerCase() === "agent"
  );
  const assigned = agentAssignmentCalls(graph.segments ?? []);
  return {
    agentLaunchTurns: new Map(agents.map((node) => [node.index, node.turn])),
    agentAssignments: new Map(
      agents.map((node) => [
        node.index,
        assigned.get(node.line) ?? new Map<string, string>(),
      ])
    ),
  };
}

function agentAssignmentCalls(
  events: readonly SegmentEvent[]
): Map<number, Map<string, string>> {
  const calls = new Map<number, Map<string, string>>();
  for (const { kind, call, detail, targets } of events) {
    const [target] = targets;
    if (
      kind === SegmentKind.Launch &&
      call &&
      detail &&
      target &&
      targets.length === 1
    ) {
      const children = calls.get(call) ?? new Map<string, string>();
      children.set(detail, target);
      calls.set(call, children);
    }
  }
  return calls;
}

type WitnessFrame = {
  request: LedgerRequest;
  nodes: readonly Node[];
  window: RequestWindow;
  slots: PaymentSlot[];
  segment?: string;
  child?: ChildDeliverables;
  guarded: boolean;
  horizon: EvidenceHorizon;
};

function witnessSlots(
  witnesses: PaidWitnesses,
  frame: WitnessFrame
): PaymentSlot[] {
  const { request, nodes, window, slots, segment, child, guarded, horizon } =
    frame;
  const existing = slots.map(({ proof, replacement }) => replacement ?? proof);
  const localFrame = child
    ? slots.map((slot) => withoutInheritedConflict(slot, guarded))
    : existing;
  const complete = acceptsCompleteWitness(localFrame)
    ? witnesses.complete(request, nodes, window, horizon)
    : undefined;
  const proved =
    complete ??
    (child &&
    acceptsChildWitness(
      slots.map((slot) => withoutInheritedScope(slot, guarded)),
      nodes
    )
      ? child.child(request, nodes, window, horizon)
      : undefined) ??
    (segment === undefined && acceptsPaidAction(existing)
      ? witnesses.fallback(request, nodes, window)
      : undefined);
  if (proved && hasRecipientChange(existing, proved)) {
    return proved.map((proof) => ({ proof }));
  }
  return slots;
}

function witnessedChild(
  options: AttributionOptions,
  process: number
): readonly Decision[] | undefined {
  if (options.confirmedChildProcesses?.has(process)) {
    return options.child?.get(process) ?? [];
  }
}

function withoutInheritedConflict(
  slot: PaymentSlot,
  guarded: boolean
): Decision {
  const { proof, replacement } = slot;
  if (
    proof.incoming &&
    (proof.reason === Reason.Conflict ||
      (guarded && proof.reason === Reason.MissingLaunch))
  ) {
    return { ...proof, reason: Reason.MissingEvidence };
  }
  return replacement ?? proof;
}

function withoutInheritedScope(slot: PaymentSlot, guarded: boolean): Decision {
  const { proof, replacement } = slot;
  if (
    proof.incoming &&
    proof.basis === Basis.Launch &&
    proof.reason === Reason.PeerWork
  ) {
    return { ...proof, basis: Basis.Scope };
  }
  return guarded
    ? withoutInheritedConflict(slot, true)
    : (replacement ?? proof);
}

function hasRecipientChange(
  existing: readonly Decision[],
  proposed: readonly Decision[]
): boolean {
  const target = proposed.length === 1 ? proposed[0] : undefined;
  return (
    !target ||
    existing.some(
      (pick) => recipientKey(pick.recipient) !== recipientKey(target.recipient)
    )
  );
}

function taskEvidence(
  nodes: readonly Node[],
  local: LocalAttribution,
  options: AttributionOptions,
  process: number,
  segment?: string
): { node?: Node; slots: PaymentSlot[] }[] {
  const items = nodes.length ? nodes : [undefined];
  const working = segment
    ? decided(segmentArtifact(segment), Basis.Segment, Reason.WorkingArtifact)
    : undefined;
  return items.map((node) => {
    const child = options.child?.get(process);
    const assigned = child?.map((proof) => ({
      ...proof,
      incoming: true as const,
    }));
    const base = node ? local.get(node.index) : undefined;
    const proofs = base ?? assigned ?? [unknown()];
    const slots = proofs.map(
      (proof): PaymentSlot => ({
        proof,
        replacement:
          working &&
          !isConflictDecision(proof) &&
          (proof.scopeFallback ||
            proof.basis === Basis.Scope ||
            proof.reason === Reason.MissingEvidence)
            ? working
            : undefined,
      })
    );
    return { node, slots };
  });
}

function isConflictDecision(pick: Pick<Decision, "reason">): boolean {
  return (
    pick.reason === Reason.Conflict || pick.reason === Reason.UnmeasuredWeights
  );
}

function taskShare(
  node: Node | undefined,
  slots: readonly PaymentSlot[],
  options: AttributionOptions,
  horizon: EvidenceHorizon,
  incoming: readonly Decision[] | undefined
): TaskShare {
  const linked =
    horizon === EvidenceHorizon.CompletedCapture
      ? ((node ? options.launch?.get(node.index) : undefined) ?? incoming)
      : undefined;
  return {
    node,
    proofs: slots.map(({ proof, replacement }) => replacement ?? proof),
    linked,
    peerOnly: node && options.launch?.has(node.index) ? true : undefined,
    weight: node ? Math.max(node.bytes, 1) : 1,
  };
}

function itemsByRequest(nodes: readonly Node[]): Map<string, Node[]> {
  const grouped = new Map<string, Node[]>();
  const wrappers = new Set(
    nodes.map((node) => node.nestedIn).filter((id) => id !== undefined)
  );
  for (const node of nodes) {
    if (
      !node.requestId ||
      node.kind === NodeKind.Prompt ||
      (node.stepId && wrappers.has(node.stepId))
    ) {
      continue;
    }
    const group = grouped.get(node.requestId) ?? [];
    group.push(node);
    grouped.set(node.requestId, group);
  }
  return grouped;
}

type RequestPick = Decision & { incoming?: true };
export type PaymentSlot = { proof: RequestPick; replacement?: Decision };

function sessionAllocator(
  graph: CaptureGraph,
  tasks: WrittenTasks,
  horizon: EvidenceHorizon,
  rank: ReadonlyMap<string, number>,
  ownedSetupWrites?: readonly Decision[]
): (
  request: LedgerRequest,
  slots: readonly PaymentSlot[]
) => RequestAttribution {
  const thread = graph.ledger.threads[0];
  const rootSetup = !thread || thread.sessionId === thread.id;
  return (request, slots) => {
    const rebuilt = request.rebuild
      ? allocateSlots(request.rebuild.units, slots, rank)
      : undefined;
    const remaining = request.rebuild
      ? withoutUnits(request.units, request.rebuild.units)
      : request.units;
    const ordinary = rootSetup
      ? allocateSetup(
          request,
          remaining,
          slots,
          tasks,
          horizon,
          rank,
          ownedSetupWrites
        )
      : allocateSlots(remaining, slots, rank);
    const allocations = rebuilt
      ? mergeAllocatedSlots(
          [...ordinary, ...assignUsage(rebuilt, UsageKind.Carry)],
          request.units
        )
      : ordinary;
    return {
      request,
      allocations: reconcileUsage(
        allocations,
        request,
        allocationRanks(allocations, rank)
      ),
      rebuildAllocations: rebuilt,
    };
  };
}

function allocateSetup(
  request: LedgerRequest,
  units: Units,
  slots: readonly PaymentSlot[],
  tasks: WrittenTasks,
  horizon: EvidenceHorizon,
  rank: ReadonlyMap<string, number>,
  ownedSetupWrites?: readonly Decision[]
): Allocation[] {
  const setup = request.parts.overhead;
  if (!Object.keys(setup).length) {
    return allocateSlots(units, slots, rank);
  }

  const local = tasks.setupWrites(request, horizon);
  const external =
    horizon === EvidenceHorizon.CompletedCapture
      ? (ownedSetupWrites ?? [])
      : [];
  const observed = external.length
    ? [...local, ...external].map((pick) => ({ ...pick, weight: 1 }))
    : local;
  const targets = new Map<string, Decision>();
  let unresolved = 0;
  for (const pick of observed) {
    if (pick.recipient.kind === Remainder.Unknown) {
      unresolved += pick.weight;
    } else {
      const key = recipientKey(pick.recipient);
      const prior = targets.get(key);
      targets.set(key, {
        ...pick,
        weight: external.length ? 1 : (prior?.weight ?? 0) + pick.weight,
      });
    }
  }
  const fallback =
    !unresolved && tasks.sessionClosed(request, horizon)
      ? decided({ kind: Remainder.Other }, Basis.Remainder, Reason.NoArtifact)
      : unknown();
  const setupProofs = [...targets.values()];
  if (unresolved) {
    setupProofs.push({ ...unknown(), weight: unresolved });
  }
  const setupSlots = (setupProofs.length ? setupProofs : [fallback]).map(
    (proof) => ({ proof })
  );
  return mergeAllocatedSlots(
    [
      ...allocateSlots(withoutUnits(units, setup), slots, rank),
      ...assignUsage(allocateSlots(setup, setupSlots, rank), UsageKind.Setup),
    ],
    units
  );
}

export function ownedSetupRecipients(graph: CaptureGraph): Decision[] {
  return new WrittenTasks(graph).setupWrites();
}

function withoutUnits(units: Units, part: Units): Units {
  const rest = { ...units };
  for (const kind of tokenKinds) {
    const used = part[kind] ?? 0;
    if (used > 0) {
      const left = (units[kind] ?? 0) - used;
      if (left > 0) {
        rest[kind] = left;
      } else {
        delete rest[kind];
      }
    }
  }
  return rest;
}

function allocateSlots(
  units: Units,
  slots: readonly PaymentSlot[],
  rank?: ReadonlyMap<string, number>
): Allocation[] {
  const weights = slots.map(({ proof }) => proof.weight);
  const out: Allocation[] = slots.map(({ proof, replacement }) => {
    const pick = replacement ?? proof;
    const { recipient } = pick;
    if (!paidRecipient(recipient)) {
      return {
        basis: Basis.Remainder,
        reason: Reason.MissingEvidence,
        recipient: { kind: Remainder.Unknown },
        cardAdmitted: cardAdmission(false),
        units: {},
      };
    }
    const { basis, reason } = pick;
    return {
      basis,
      reason,
      recipient,
      cardAdmitted: cardAdmission(false),
      units: {},
    };
  });
  const tieRanks =
    rank &&
    allocationRanks(
      slots.map(({ proof }) => proof),
      rank
    );
  for (const kind of tokenKinds) {
    const measured = units[kind];
    if (measured === undefined) {
      continue;
    }
    const counts = splitWhole(measured, weights, tieRanks);
    for (const [i, value] of counts.entries()) {
      const allocation = out[i];
      if (allocation && (value > 0 || out.length === 1)) {
        allocation.units[kind] = value;
      }
    }
  }
  return mergeAllocatedSlots(out, units);
}

function allocationRanks(
  allocations: readonly Pick<Decision, "recipient">[],
  rank: ReadonlyMap<string, number>
): number[] {
  return allocations.map(
    ({ recipient }) =>
      rank.get(recipientKey(recipient)) ?? Number.MAX_SAFE_INTEGER
  );
}

function mergeAllocatedSlots(
  slots: readonly Allocation[],
  units: Units
): Allocation[] {
  const result = new Map<string, Allocation>();
  for (const slot of slots) {
    if (!Object.keys(slot.units).length) {
      continue;
    }
    const key = recipientKey(slot.recipient);
    const previous = result.get(key);
    if (!previous) {
      result.set(key, slot);
    } else if (
      (previous.basis === Basis.Segment && slot.basis !== Basis.Segment) ||
      (isConflictDecision(slot) && !isConflictDecision(previous))
    ) {
      mergeUnits(slot.units, previous.units);
      slot.usageBreakdown = mergeUsage(
        slot.usageBreakdown,
        previous.usageBreakdown
      );
      result.set(key, slot);
    } else {
      mergeUnits(previous.units, slot.units);
      previous.usageBreakdown = mergeUsage(
        previous.usageBreakdown,
        slot.usageBreakdown
      );
    }
  }
  const only = result.size === 1 ? result.values().next().value : undefined;
  if (only) {
    only.units = { ...units };
  }
  for (const allocation of result.values()) {
    for (const kind of tokenKinds) {
      if (units[kind] === 0) {
        allocation.units[kind] = 0;
      }
    }
  }
  return [...result.values()];
}

function addArtifact(
  mix: LinkMix,
  artifact: NonNullable<ReturnType<typeof artifactRecipient>>,
  weight = 1
): void {
  if (
    !mix.items.some(
      (entry) => artifactKey(entry.artifact) === artifactKey(artifact)
    )
  ) {
    mix.items.push({ artifact, weight });
  }
}

function launchUse(node: Node, local: LocalAttribution): LinkMix {
  const mix: LinkMix = { known: node.failed === false, items: [] };
  for (const decision of local.get(node.index) ?? []) {
    const artifact = artifactRecipient(decision.recipient);
    if (
      artifact &&
      (decision.basis === Basis.Use || decision.basis === Basis.Trace)
    ) {
      addArtifact(mix, artifact, decision.weight);
    }
  }
  return mix;
}

function registerLaunch(
  node: Node,
  launches: Map<string, number | null>
): void {
  if (node.failed !== false) {
    return;
  }
  for (const id of node.resultThreadRefs ?? []) {
    launches.set(id, launches.has(id) ? null : node.index);
  }
}

function recordFollower(
  node: Node,
  launches: ReadonlyMap<string, number | null>,
  followers: CaptureSummary["launchFollowers"]
): void {
  if (
    node.failed !== true &&
    (node.operation === Operation.Wait || node.operation === Operation.Status)
  ) {
    const matches = new Set(node.threadRefs?.map((id) => launches.get(id)));
    const match = matches.values().next().value;
    if (matches.size === 1 && match !== undefined && match !== null) {
      followers.push([node.index, match]);
    }
  }
}

function uncertainWrite(node: Node): boolean {
  return (
    node.operation === Operation.Mutate &&
    (node.effectVerdict === EffectVerdict.Conflict ||
      (node.failed !== true &&
        (node.resultLine === undefined ||
          node.effectVerdict === EffectVerdict.Unverified)))
  );
}
