import { settledBranchWrite } from "./branch-writes.ts";
import { isPushLinked } from "./commit-push-links.ts";
import { EffectVerdict } from "./effects.ts";
import { type Artifact, ArtifactKind, artifactKey } from "./evidence-terms.ts";
import {
  type CaptureGraph,
  type Node,
  NodeKind,
  Operation,
} from "./graph-model.ts";
import type { LedgerRequest } from "./ledger.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import { EvidenceHorizon } from "./paid-witnesses.ts";
import { type PullHead, pullHeadIndex } from "./pull-head.ts";
import {
  type ConsumedReport,
  ReportWriteContext,
} from "./report-write-context.ts";
import {
  type SegmentEvent,
  SegmentKind,
  segmentArtifact,
  unique,
} from "./segment-events.ts";
import { documentBasename } from "./segment-prompts.ts";
import { type Task, TaskOwnership } from "./task-ownership.ts";
import { groupDirectory } from "./workspace-ledger.ts";

export type TaskWrite = {
  artifact: Artifact;
  call: Node;
  receipt: number;
  cwd?: string;
  task: Task;
  statusOnly?: true;
  materialPath?: string;
  push?: true;
  proof?: true;
};

type PacketRecord = { artifact: Artifact; line: number; folder?: string };

export class TaskWrites {
  readonly ownership: TaskOwnership;
  readonly reports: ConsumedReport[];
  readonly readbacks: ReportWriteContext;
  private readonly byTask = new Map<Task, TaskWrite[]>();
  private readonly byCall = new Map<number, TaskWrite[]>();
  private readonly byArtifact = new Map<string, TaskWrite[]>();
  private readonly byWorkspace = new Map<string, TaskWrite[]>();
  private readonly ledger: TaskWrite[] = [];
  private readonly unproved = new Map<Task, Node[]>();
  private readonly checklists = new Map<
    Task,
    { line: number; open: boolean }[]
  >();
  private readonly heads = new Map<
    string,
    { head: PullHead; line: number; node: Node }[]
  >();
  private readonly segmentIntents = new Set<number>();
  private readonly subjectsByCall = new Map<
    number,
    { artifact: Artifact; line: number }[]
  >();
  private readonly checkouts: readonly SegmentEvent[];
  private readonly packetByCall = new Map<number, PacketRecord | null>();
  private readonly packetReadByCall = new Map<number, PacketRecord | null>();
  private readonly setupCalls: ReadonlySet<string>;

  constructor(graph: CaptureGraph) {
    this.ownership = new TaskOwnership(graph);
    this.checkouts = (graph.segments ?? []).filter(
      ({ kind }) => kind === SegmentKind.CheckoutIntent
    );
    this.readbacks = new ReportWriteContext(graph, (left, right) =>
      this.ownership.sameFence(left, right)
    );
    this.setupCalls = new Set(
      graph.ledger.requests
        .filter(({ initialSetupUsed }) => initialSetupUsed)
        .map(({ id }) => id)
    );
    const calls = new Map<number, Node[]>();
    for (const node of graph.nodes) {
      if (node.kind === NodeKind.Call) {
        append(calls, node.line, node);
        this.observeCall(node);
      }
      for (const head of node.pullHeads ?? []) {
        append(this.heads, artifactKey(head.pull), {
          head,
          line: node.resultLine ?? node.line,
          node,
        });
      }
    }
    this.observeSegments(graph.segments ?? [], calls);
    this.observeMaterial(graph);
    for (const group of calls.values()) {
      for (const node of group) {
        if (this.hasIntent(node)) {
          append(
            this.unproved,
            this.ownership.at(node.ownerLine ?? node.line),
            node
          );
        }
      }
    }
    this.reports = this.readbacks.bind(graph);
  }

  packet(node: Node, close: number): Artifact | undefined {
    return this.visiblePacket(node, close)?.artifact;
  }

  packetFolder(node: Node, close: number): string | undefined {
    const intent = this.packetReadByCall.get(node.line);
    return (
      this.visiblePacket(node, close)?.folder ??
      (intent && intent.line <= close ? intent.folder : undefined)
    );
  }

  subjects(node: Node, close: number): Artifact[] {
    return (this.subjectsByCall.get(node.index) ?? [])
      .filter(({ line }) => line <= close)
      .map(({ artifact }) => artifact);
  }

  sameCheckout(left: number, right: number): boolean {
    return !this.checkouts.some(({ line }) => line > left && line <= right);
  }

  sameDirectoryCheckout(
    left: number,
    right: number,
    directory: string,
    branch?: string,
    covers?: (cwd: string) => boolean
  ): boolean {
    return !this.checkouts.some(
      ({ line, cwd, targets: [target] }) =>
        line > left &&
        line <= right &&
        (cwd === undefined ||
          groupDirectory(cwd, directory) ||
          groupDirectory(directory, cwd) ||
          covers?.(cwd)) &&
        (target === undefined || target !== branch)
    );
  }

  processWrites(): Map<number, Artifact[]> {
    const byProcess = new Map<number, Artifact[]>();
    for (const { artifact, write } of this.canonicalWrites(
      this.byArtifact.values(),
      Number.POSITIVE_INFINITY
    )) {
      append(byProcess, write.task.process, artifact);
    }
    return byProcess;
  }

  forCall(node: Node, close: number): readonly TaskWrite[] {
    return visible(this.byCall.get(node.index), close);
  }

  forTask(task: Task, close: number): readonly TaskWrite[] {
    return visible(this.byTask.get(task), close);
  }

  forWorkspace(directory: string, close: number): readonly TaskWrite[] {
    return [...this.byWorkspace].flatMap(([written, writes]) =>
      groupDirectory(directory, written) ? visible(writes, close) : []
    );
  }

  workspaceDirectories(): string[] {
    return [...this.byWorkspace.keys()];
  }

  ledgerWrites(close: number): readonly TaskWrite[] {
    return visible(this.ledger, close);
  }

  forArtifact(
    artifact: Artifact,
    line: number,
    close: number
  ): readonly TaskWrite[] {
    const direct = visible(this.byArtifact.get(artifactKey(artifact)), close);
    return direct.filter((write) =>
      this.ownership.sameFence(write.call.line, line)
    );
  }

  canonical(
    artifact: Artifact,
    line: number,
    close: number
  ): Artifact | undefined {
    if (artifact.kind === ArtifactKind.PullRequest) {
      const observations = (this.heads.get(artifactKey(artifact)) ?? []).filter(
        ({ line: proof, node }) =>
          proof <= close &&
          this.ownership.sameFence(node.line, proof) &&
          this.ownership.sameFence(node.line, line)
      );
      const heads = pullHeadIndex(observations.map(({ head }) => head));
      return heads.get(artifactKey(artifact)) ?? undefined;
    }
    if (artifact.kind === ArtifactKind.Commit || isLocalDocument(artifact)) {
      return;
    }
    return artifact;
  }

  pending(node: Node, close: number): boolean {
    return (
      node.line <= close &&
      this.hasIntent(node) &&
      !(
        this.forCall(node, close).length ||
        (node.resultLine !== undefined &&
          node.resultLine <= close &&
          (node.failed ||
            node.effectVerdict === EffectVerdict.Noop ||
            node.branchCommit))
      )
    );
  }

  unresolved(task: Task, close: number): boolean {
    return (this.unproved.get(task) ?? []).some((node) =>
      this.pending(node, close)
    );
  }

  complete(task: Task, close: number): boolean {
    return (
      task.finalLine !== undefined &&
      task.finalLine <= close &&
      !this.unresolved(task, close) &&
      !this.checklists.get(task)?.findLast(({ line }) => line <= close)?.open
    );
  }

  setup(close: number): { artifact: Artifact; weight: number }[] {
    const writes = this.canonicalWrites(this.byArtifact.values(), close);
    const counts = new Map<string, { artifact: Artifact; weight: number }>();
    const setupOnly = writes.every(
      ({ write }) =>
        write.call.requestId && this.setupCalls.has(write.call.requestId)
    );
    for (const { artifact } of writes) {
      const key = artifactKey(artifact);
      counts.set(key, {
        artifact,
        weight: setupOnly ? (counts.get(key)?.weight ?? 0) + 1 : 1,
      });
    }
    return [...counts.values()];
  }

  private canonicalWrites(
    groups: Iterable<readonly TaskWrite[]>,
    close: number
  ): { write: TaskWrite; artifact: Artifact }[] {
    const writes = [...groups]
      .flat()
      .filter(({ receipt }) => receipt <= close)
      .sort((a, b) => a.receipt - b.receipt);
    return writes.flatMap((write) => {
      const artifact = this.canonical(write.artifact, write.call.line, close);
      return artifact ? [{ write, artifact }] : [];
    });
  }

  private observeMaterial(graph: CaptureGraph): void {
    for (const material of graph.handbacks?.materialReceipts ?? []) {
      const node = graph.nodes[material.node];
      if (
        node &&
        !node.failed &&
        node.effectVerdict !== EffectVerdict.Conflict
      ) {
        const artifact = material.artifact;
        const publication = node.branch;
        const qualified =
          material.line === node.resultLine &&
          artifact.kind === ArtifactKind.Branch &&
          !artifact.repo &&
          node.branchPublication === artifact.id &&
          publication?.repo &&
          publication.id === artifact.id
            ? publication
            : undefined;
        this.record(node, material.line, qualified ?? artifact);
      }
    }
  }

  private observeCall(node: Node): void {
    const task = this.ownership.at(node.ownerLine ?? node.line);
    if (
      node.checklistOpen !== undefined &&
      node.resultLine !== undefined &&
      !node.failed &&
      this.ownership.at(node.resultLine) === task
    ) {
      append(this.checklists, task, {
        line: node.resultLine,
        open: node.checklistOpen,
      });
    }
    const artifact = node.effect ?? settledBranchWrite(node);
    if (
      artifact &&
      node.resultLine !== undefined &&
      !node.failed &&
      node.effectVerdict !== EffectVerdict.Conflict
    ) {
      this.record(node, node.effectLine ?? node.resultLine, artifact);
    }
  }

  private observeSegments(
    events: readonly SegmentEvent[],
    calls: ReadonlyMap<number, Node[]>
  ): void {
    for (const event of events) {
      if (event.kind === SegmentKind.PullHead) {
        this.observeSegmentHead(event, calls.get(event.call ?? -1) ?? []);
      } else {
        this.observeSegment(event, calls);
      }
    }
  }

  private observeSegment(
    event: SegmentEvent,
    calls: ReadonlyMap<number, Node[]>
  ): void {
    const {
      call,
      kind,
      targets: [target],
    } = event;
    if (
      kind === SegmentKind.PullMutateIntent ||
      kind === SegmentKind.DocumentWriteIntent
    ) {
      this.segmentIntents.add(event.line);
    }
    if (
      (kind === SegmentKind.PullRead || kind === SegmentKind.DocumentRead) &&
      call !== undefined &&
      target
    ) {
      const owner = receiptOwner(event, calls.get(call) ?? []);
      if (owner) {
        append(this.subjectsByCall, owner.index, {
          artifact: segmentArtifact(target),
          line: event.line,
        });
      }
    }
    if (
      (kind === SegmentKind.BranchReview ||
        kind === SegmentKind.BranchReviewIntent) &&
      call !== undefined &&
      target
    ) {
      recordPacket(
        kind === SegmentKind.BranchReview
          ? this.packetByCall
          : this.packetReadByCall,
        call,
        target,
        event
      );
    }
    if (!(call !== undefined && target && acceptedReceipt(event))) {
      return;
    }
    const node = receiptOwner(event, calls.get(call) ?? []);
    if (!node) {
      return;
    }
    this.record(node, event.line, segmentWriteArtifact(event, target), event);
  }

  private observeSegmentHead(
    event: SegmentEvent,
    candidates: readonly Node[]
  ): void {
    const node = receiptOwner(event, candidates);
    const [target] = event.targets;
    if (node && target && event.pullHead) {
      const pull = segmentArtifact(target);
      append(this.heads, artifactKey(pull), {
        head: { pull, ...event.pullHead },
        line: event.line,
        node,
      });
    }
  }

  private hasIntent(node: Node): boolean {
    return (
      node.kind === NodeKind.Call &&
      node.tool !== "update_plan" &&
      (node.operation === Operation.Mutate ||
        (node.operation === Operation.Review && Boolean(node.tool)) ||
        node.commitIntent === true ||
        this.segmentIntents.has(node.line))
    );
  }

  private record(
    node: Node,
    receipt: number,
    artifact: Artifact,
    event?: SegmentEvent
  ): void {
    const task = this.ownership.at(node.ownerLine ?? node.line);
    const cwd = event?.cwd ?? node.cwd;
    if (!matchesCommission(task, artifact, cwd) || isLocalDocument(artifact)) {
      return;
    }
    const push =
      event?.kind === SegmentKind.BranchPublication ||
      (!event &&
        artifact.kind === ArtifactKind.Branch &&
        node.branchPublication === artifact.id)
        ? true
        : undefined;
    const proof =
      push && (event ? event.publishedObject : node.publishedObject);
    if (this.ownership.at(receipt) !== task) {
      this.recordWorkspace({
        artifact,
        call: node,
        cwd,
        receipt,
        task,
        push,
        proof,
      });
      return;
    }
    const statusOnly =
      node.statusWrite || event?.detail === "status" ? true : undefined;
    const wrappedDuplicate =
      event?.verified &&
      node.tool === "exec" &&
      node.stepId &&
      (this.byTask.get(task) ?? []).some(
        (entry) =>
          entry.call.nestedIn === node.stepId &&
          artifactKey(entry.artifact) === artifactKey(artifact) &&
          entry.cwd === cwd
      );
    if (wrappedDuplicate) {
      return;
    }
    const existing = this.byCall
      .get(node.index)
      ?.find((entry) => artifactKey(entry.artifact) === artifactKey(artifact));
    if (existing) {
      existing.receipt = Math.min(existing.receipt, receipt);
      existing.statusOnly ??= statusOnly;
      existing.materialPath ??= event?.proofPath;
      existing.push ??= push;
      existing.proof ??= proof;
      if (statusOnly) {
        this.readbacks.recordStatus(node.index, existing);
      }
      return;
    }
    const write: TaskWrite = {
      artifact,
      call: node,
      cwd,
      receipt,
      task,
      statusOnly,
      materialPath: event?.proofPath,
      push,
      proof,
    };
    append(this.byCall, node.index, write);
    append(this.byTask, task, write);
    append(this.byArtifact, artifactKey(artifact), write);
    this.recordWorkspace(write);
    this.readbacks.recordWrite(node.index, write);
    if (statusOnly) {
      this.readbacks.recordStatus(node.index, write);
    }
  }

  private recordWorkspace(write: TaskWrite): void {
    this.ledger.push(write);
    if (write.cwd) {
      append(this.byWorkspace, write.cwd, write);
    }
  }

  private visiblePacket(node: Node, close: number): PacketRecord | undefined {
    const record = this.packetByCall.get(node.line);
    if (record && record.line <= close) {
      return record;
    }
  }
}

export function settlementClose(
  request: LedgerRequest,
  horizon: EvidenceHorizon
): number {
  return horizon === EvidenceHorizon.CompletedCapture
    ? Number.POSITIVE_INFINITY
    : request.lastLine;
}

function acceptedReceipt(event: SegmentEvent): boolean {
  return (
    (event.kind === SegmentKind.BranchCommit &&
      (!receiptFeatures.commitNeedsPush || isPushLinked(event))) ||
    event.kind === SegmentKind.PullCreate ||
    (event.verified === true &&
      (event.kind === SegmentKind.BranchPublication ||
        event.kind === SegmentKind.PullMutate ||
        event.kind === SegmentKind.DocumentComment ||
        event.kind === SegmentKind.DocumentCreate ||
        event.kind === SegmentKind.DocumentWrite))
  );
}

function segmentWriteArtifact(event: SegmentEvent, target: string): Artifact {
  if (
    event.kind === SegmentKind.BranchCommit ||
    event.kind === SegmentKind.BranchPublication
  ) {
    const repo = event.branchRepository;
    return { kind: ArtifactKind.Branch, id: target, ...(repo && { repo }) };
  }
  return segmentArtifact(target);
}

function receiptOwner(
  event: SegmentEvent,
  nodes: readonly Node[]
): Node | undefined {
  const receipt = event.commit?.receipt ?? event.dispatchResult ?? event.line;
  return unique(
    nodes.filter(
      (node) =>
        !node.failed &&
        node.effectVerdict !== EffectVerdict.Conflict &&
        node.effectVerdict !== EffectVerdict.Noop &&
        node.resultLine === receipt &&
        (event.kind !== SegmentKind.DocumentWrite ||
          node.effectLine === undefined ||
          node.effectLine <= event.line) &&
        (event.callId === undefined ||
          node.stepId === event.callId ||
          (event.verified &&
            node.tool === "exec" &&
            event.callId.startsWith(`${node.line}:`)))
    )
  );
}

function matchesCommission(
  task: Task,
  artifact: Artifact,
  cwd?: string
): boolean {
  const commissioned = task.assignment?.branch;
  return (
    !commissioned ||
    artifact.kind !== ArtifactKind.Branch ||
    (commissioned.artifact.id === artifact.id && commissioned.cwd === cwd)
  );
}

function isLocalDocument(artifact: Artifact): boolean {
  return (
    artifact.kind === ArtifactKind.Document &&
    documentBasename(artifact.id) === artifact.id
  );
}

function visible(
  writes: readonly TaskWrite[] | undefined,
  close: number
): TaskWrite[] {
  return (writes ?? []).filter(({ receipt }) => receipt <= close);
}

function recordPacket(
  packets: Map<number, PacketRecord | null>,
  call: number,
  target: string,
  event: SegmentEvent
): void {
  const prior = packets.get(call);
  const conflict = prior === null || (prior && prior.artifact.id !== target);
  packets.set(
    call,
    conflict
      ? null
      : {
          artifact: { kind: ArtifactKind.Branch, id: target },
          line: event.line,
          ...(event.reviewPath && { folder: event.reviewPath }),
        }
  );
}

function append<K, T>(map: Map<K, T[]>, key: K, item: T): void {
  const entries = map.get(key) ?? [];
  entries.push(item);
  map.set(key, entries);
}
