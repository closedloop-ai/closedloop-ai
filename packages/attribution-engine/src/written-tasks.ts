import { dirname } from "node:path";
import { type AwaitedChild, awaitedPayment } from "./awaited-writes.ts";
import type { RunProof } from "./ci-evidence.ts";
import { EffectVerdict } from "./effects.ts";
import {
  type Artifact,
  ArtifactKind,
  artifactKey,
  isDocument,
} from "./evidence-terms.ts";
import type { ExternalWrite } from "./external-writes.ts";
import {
  type CaptureGraph,
  EdgeKind,
  type Node,
  NodeKind,
  Operation,
} from "./graph-model.ts";
import { implementationFirst } from "./implementation-first.ts";
import type { LedgerRequest } from "./ledger.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import type { EvidenceHorizon } from "./paid-witnesses.ts";
import { PlanMaterialUse, reusesDocument } from "./plan-material-use.ts";
import {
  Basis,
  type Decision,
  decided,
  Reason,
  Remainder,
  unknown,
} from "./recipient.ts";
import type { ConsumedReport } from "./report-write-context.ts";
import { Detector } from "./rules/detectors.ts";
import type { Task } from "./task-ownership.ts";
import { settlementClose, type TaskWrite, TaskWrites } from "./task-writes.ts";
import {
  groupDirectory,
  WorkspaceLedger,
  workspaceFallback,
} from "./workspace-ledger.ts";

export type TaskShare = {
  node?: Node;
  proofs: readonly Decision[];
  linked?: readonly Decision[];
  peerOnly?: true;
  weight: number;
};

type ShareContext = {
  line: number;
  close: number;
  task: Task;
  cwd?: string;
  node?: Node;
};

type Destination = { write: TaskWrite; artifact: Artifact };

const other = decided(
  { kind: Remainder.Other },
  Basis.Remainder,
  Reason.NoArtifact
);

export class WrittenTasks {
  readonly reports: readonly ConsumedReport[];
  private readonly index: TaskWrites;
  private readonly awaited: readonly AwaitedChild[] | undefined;
  private readonly workspace: WorkspaceLedger;
  private readonly provenUses = new Map<number, Node[]>();
  private readonly planMaterial = new PlanMaterialUse();
  private readonly statusConsumers = new Map<number, Node[]>();
  private readonly reusedDocuments = new Map<number, Node[]>();
  private readonly exactReadbacks = new Map<number, Node[]>();
  private readonly lastLine: number;
  private readonly reportReadbacks: ReadonlySet<number>;
  private readonly completed = new WeakMap<
    Task,
    { writes: readonly TaskWrite[]; candidates: Destination[] }
  >();
  private readonly gaps: readonly number[];
  private readonly runs = new Map<
    string,
    { proof: RunProof; line: number }[]
  >();

  constructor(
    graph: CaptureGraph,
    awaited?: readonly AwaitedChild[],
    external?: readonly ExternalWrite[]
  ) {
    this.awaited = awaited;
    this.index = new TaskWrites(graph);
    this.workspace = WorkspaceLedger.of(graph, this.index, external);
    this.gaps = graph.gapLines ?? [];
    this.reports = this.index.reports;
    this.reportReadbacks = new Set(graph.handbacks?.materialReadbacks);
    this.lastLine = Math.max(
      graph.nodes.at(-1)?.line ?? 0,
      graph.gapLines?.at(-1) ?? 0
    );
    for (const node of graph.nodes) {
      this.planMaterial.observe(node);
      for (const proof of node.ciProofs ?? []) {
        const entries = this.runs.get(proof.run.id) ?? [];
        entries.push({ proof, line: node.resultLine ?? node.line });
        this.runs.set(proof.run.id, entries);
      }
    }
    this.indexUses(graph);
  }

  settle(
    shares: readonly TaskShare[],
    request: LedgerRequest,
    horizon: EvidenceHorizon
  ): Decision[] {
    const close = settlementClose(request, horizon);
    const at = (node?: Node): ShareContext => {
      const line = node?.ownerLine ?? node?.line ?? request.firstLine;
      const task = this.index.ownership.at(line);
      return { line, close, task, cwd: node?.cwd ?? request.cwd, node };
    };
    const first = implementationFirst(shares, (call) =>
      this.workspace.pay(at(call))
    );
    return shares.flatMap((share) => {
      const { node, weight } = share;
      const context = at(node);
      const decisions =
        context.task.process === request.process && context.line <= close
          ? first(this.resolve(share, context))
          : [unknown()];
      const sum = decisions.reduce(
        (total, decision) => total + decision.weight,
        0
      );
      return decisions.map((decision) => ({
        ...decision,
        weight: (weight * decision.weight) / sum,
      }));
    });
  }

  processWrites(): Map<number, Artifact[]> {
    return this.index.processWrites();
  }

  setupWrites(request?: LedgerRequest, horizon?: EvidenceHorizon): Decision[] {
    const close =
      request && horizon
        ? settlementClose(request, horizon)
        : Number.POSITIVE_INFINITY;
    return this.index.setup(close).map(({ artifact, weight }) => ({
      ...decided(artifact, Basis.Trace, Reason.TracedUse),
      weight,
    }));
  }

  sessionClosed(request: LedgerRequest, horizon: EvidenceHorizon): boolean {
    return this.index.complete(
      this.index.ownership.at(this.lastLine),
      settlementClose(request, horizon)
    );
  }

  private indexUses(graph: CaptureGraph): void {
    for (const edge of graph.edges) {
      const sink = graph.nodes[edge.to];
      const source = graph.nodes[edge.from];
      if (source && sink && edge.kind === EdgeKind.IdReference) {
        this.indexObjects(source, sink);
      }
      if (sink && edge.kind === EdgeKind.Readback) {
        const uses = this.exactReadbacks.get(edge.from) ?? [];
        uses.push(sink);
        this.exactReadbacks.set(edge.from, uses);
      }
      if (
        sink &&
        (edge.detector === Detector.SettledReadUse ||
          edge.kind === EdgeKind.File ||
          edge.kind === EdgeKind.Name)
      ) {
        const uses = this.provenUses.get(edge.from) ?? [];
        uses.push(sink);
        this.provenUses.set(edge.from, uses);
      }
    }
  }

  private indexObjects(source: Node, sink: Node): void {
    if (reusesDocument(source, sink) || this.approvedFollowup(source, sink)) {
      const uses = this.reusedDocuments.get(source.index) ?? [];
      uses.push(sink);
      this.reusedDocuments.set(source.index, uses);
    }
    if (sink.statusWrite) {
      const consumers = this.statusConsumers.get(source.index) ?? [];
      consumers.push(sink);
      this.statusConsumers.set(source.index, consumers);
    }
  }

  private resolve(share: TaskShare, context: ShareContext): Decision[] {
    const awaited = awaitedPayment(context.node, this.awaited);
    if (awaited) {
      return awaited;
    }
    const direct = this.directUse(share, context);
    if (direct) {
      return direct;
    }
    const { node, close, line } = context;
    const { writes, candidates } = this.outputs(context);
    const matching = candidates.filter((candidate) =>
      this.explicitUse(candidate, context, share.proofs)
    );
    if (matching.length) {
      let reason: Reason = Reason.TracedUse;
      if (node && this.index.packet(node, close)) {
        reason = Reason.CompleteWitness;
      } else if (matching.every(({ write }) => write.receipt < line)) {
        reason = Reason.TaskFollowup;
      }
      return named(matching, Basis.Trace, reason);
    }
    const prep = this.preparation(candidates, context, share.proofs);
    if (prep.length) {
      return named(prep, Basis.Trace, Reason.TaskPreparation);
    }
    const prior =
      this.qualifiedFollowup(context, writes) ??
      (!writes.length && this.priorReadback(context, share.proofs));
    if (prior) {
      return prior;
    }
    const linked = compatiblePeer(share, context, writes.length > 0);
    if (linked) {
      return linked;
    }
    if (writes.length && !candidates.length) {
      return this.workspace.pay(context) ?? [unknown(Reason.UnverifiedEffect)];
    }
    const fallback = this.outcome(context, writes.length > 0);
    return (
      (workspaceFallback(fallback) && this.workspace.pay(context)) || [fallback]
    );
  }

  private directUse(
    share: TaskShare,
    context: ShareContext
  ): Decision[] | undefined {
    const { node, close, task } = context;
    const receipts = node ? this.index.forCall(node, close) : [];
    if (receipts.length) {
      return this.payment(
        receipts,
        context,
        Basis.Effect,
        Reason.ConfirmedEffect
      );
    }
    if (node?.checkedCommit) {
      return node.resultLine !== undefined && node.resultLine <= close
        ? this.checkedCommitUse(context, node.checkedCommit)
        : [unknown(Reason.MissingEvidence)];
    }
    if (node?.effectVerdict === EffectVerdict.Conflict) {
      return [unknown(Reason.Conflict)];
    }
    if (share.linked?.length && share.peerOnly) {
      return [...share.linked];
    }
    const used =
      node &&
      (this.reusedBeforeWrite(node, context) ??
        this.indexedFileUse(node, context) ??
        this.traced(node, context, share.proofs));
    if (used?.length) {
      return used;
    }
    if (
      node
        ? this.index.pending(node, close)
        : this.index.unresolved(task, close)
    ) {
      const joined =
        receiptFeatures.gapJoin && !node && this.workspace.pay(context);
      return joined || [unknown(Reason.UnverifiedEffect)];
    }
  }

  private approvedFollowup(source: Node, sink: Node): boolean {
    const target = source.target;
    return Boolean(
      source.approvedPlan &&
        target?.kind === ArtifactKind.Document &&
        source.resultLine !== undefined &&
        source.resultLine < sink.line &&
        this.index.ownership.at(source.line).assignment?.followupPlan ===
          target.id &&
        sink.effect?.kind === ArtifactKind.Issue &&
        issueCreate.test(sink.tool ?? "") &&
        sink.evidence.artifacts.some(
          (artifact) => artifactKey(artifact) === artifactKey(target)
        )
    );
  }

  private indexedFileUse(
    node: Node,
    context: ShareContext
  ): Decision[] | undefined {
    if (
      node.failed ||
      node.localPurpose ||
      node.resultLine === undefined ||
      node.resultLine > context.close ||
      !materialOperations.has(node.operation)
    ) {
      return;
    }
    const writes = this.index
      .forTask(context.task, context.close)
      .filter((write) => {
        if (
          write.call.line <= (node.resultLine ?? node.line) ||
          write.statusOnly
        ) {
          return false;
        }
        if (write.materialPath) {
          return this.planMaterial.uses(
            node,
            write.materialPath,
            write.call,
            (line) => this.index.ownership.at(line) === context.task
          );
        }
        return (
          !context.task.assignment &&
          context.task.fence > 0 &&
          write.artifact.kind === ArtifactKind.Branch &&
          write.call.stagedPaths?.some((path) =>
            node.evidence.paths.includes(path)
          )
        );
      });
    if (writes.length) {
      return this.payment(writes, context, Basis.Trace, Reason.TracedUse);
    }
  }

  private checkedCommitUse(
    context: ShareContext,
    commit: Artifact
  ): Decision[] {
    const writes = this.index
      .forTask(context.task, context.close)
      .filter((write) => {
        const recorded = write.call.commitEvidence;
        return (
          write.receipt < context.line &&
          recorded?.id === commit.id &&
          (!(commit.repo && recorded.repo) || recorded.repo === commit.repo) &&
          groupDirectory(context.cwd, write.cwd)
        );
      });
    return writes.length
      ? this.payment(writes, context, Basis.Trace, Reason.TaskFollowup)
      : [unknown(Reason.MissingEvidence)];
  }

  private reusedBeforeWrite(
    node: Node,
    context: ShareContext
  ): Decision[] | undefined {
    const writes = (this.reusedDocuments.get(node.index) ?? []).flatMap(
      (sink) =>
        this.index.ownership.at(sink.ownerLine ?? sink.line) === context.task
          ? this.index
              .forCall(sink, context.close)
              .filter(({ statusOnly }) => !statusOnly)
          : []
    );
    if (writes.length) {
      return this.payment(writes, context, Basis.Trace, Reason.TracedUse);
    }
  }

  private qualifiedFollowup(
    context: ShareContext,
    current: readonly TaskWrite[]
  ): Decision[] | undefined {
    const { node, line, close, task } = context;
    if (
      !node ||
      node.failed ||
      node.resultLine === undefined ||
      node.resultLine > close ||
      node.localPurpose ||
      task.assignment?.output ||
      task.assignment?.planOnly ||
      current.some(
        ({ call, statusOnly }) =>
          !statusOnly || call.requestId === node.requestId
      )
    ) {
      return;
    }
    if (
      this.statusConsumers
        .get(node.index)
        ?.some(
          (sink) =>
            sink.line <= close &&
            !sink.failed &&
            this.index.ownership.at(sink.line) === task
        )
    ) {
      return;
    }
    const exactPull =
      node.operation === Operation.Lookup &&
      !node.pullTargets?.length &&
      node.target?.kind === ArtifactKind.PullRequest
        ? node.target
        : undefined;
    const subjects = [
      node.paidPull ?? exactPull,
      ...this.ciSubjects(context),
    ].filter(
      (target): target is Artifact =>
        target !== undefined && Boolean(target.repo)
    );
    const writes = subjects
      .flatMap((subject) => this.index.forArtifact(subject, line, close))
      .filter(
        (write) =>
          write.receipt < line &&
          write.task !== task &&
          !write.statusOnly &&
          (!task.assignment?.artifacts.length ||
            task.assignment.artifacts.some(
              (artifact) =>
                artifactKey(artifact) === artifactKey(write.artifact)
            ))
      );
    if (writes.length) {
      return this.payment(writes, context, Basis.Trace, Reason.TaskFollowup);
    }
  }

  private priorReadback(
    context: ShareContext,
    proofs: readonly Decision[]
  ): Decision[] | undefined {
    const { node, close, task, line, cwd } = context;
    if (
      !(
        node &&
        !node.failed &&
        node.resultLine !== undefined &&
        node.resultLine <= close &&
        (node.operation === Operation.Lookup ||
          node.operation === Operation.Read ||
          node.operation === Operation.Review)
      )
    ) {
      return;
    }
    const prior = this.subjects(node, context).flatMap((artifact) =>
      this.index
        .forArtifact(artifact, line, close)
        .filter(
          (write) =>
            write.receipt < line &&
            write.task !== task &&
            this.index.sameCheckout(write.receipt, line) &&
            (sameSubjectContinuation(artifact, task, proofs) ||
              (artifact.kind === ArtifactKind.PullRequest &&
                artifact.repo &&
                groupDirectory(cwd, write.cwd)))
        )
    );
    if (prior.length) {
      return this.payment(prior, context, Basis.Trace, Reason.TaskFollowup);
    }
  }

  private outcome(context: ShareContext, wrote: boolean): Decision {
    const { node, task, line, close } = context;
    if (node && peerOperation(node)) {
      return unknown(Reason.MissingLaunch);
    }
    if (this.index.complete(task, close)) {
      return task.closedBeforeCommit && !wrote
        ? { ...other, reason: Reason.ClosedBeforeCommit }
        : other;
    }
    const truncated = this.gaps.some(
      (gap) =>
        gap >= line &&
        gap <= close &&
        (task.end === undefined || gap < task.end)
    );
    return truncated ? unknown(Reason.UnverifiedEffect) : unknown();
  }

  private outputs(context: ShareContext): {
    writes: readonly TaskWrite[];
    candidates: Destination[];
  } {
    const { task, close } = context;
    const all = close === Number.POSITIVE_INFINITY;
    const cached = all ? this.completed.get(task) : undefined;
    if (cached) {
      return cached;
    }
    const writes = this.index.forTask(task, close);
    const output = { writes, candidates: this.destinations(writes, context) };
    if (all) {
      this.completed.set(task, output);
    }
    return output;
  }

  private payment(
    writes: readonly TaskWrite[],
    context: ShareContext,
    basis: Basis,
    reason: Reason
  ): Decision[] {
    const paid = named(this.destinations(writes, context), basis, reason);
    return paid.length ? paid : [unknown(Reason.UnverifiedEffect)];
  }

  private destinations(
    writes: readonly TaskWrite[],
    context: ShareContext
  ): Destination[] {
    const candidates = writes.flatMap((write) => {
      const artifact = this.index.canonical(
        write.artifact,
        context.line,
        context.close
      );
      return artifact ? [{ artifact, write }] : [];
    });
    return candidates.filter(
      ({ artifact }) =>
        artifact.repo ||
        !candidates.some(
          ({ artifact: other }) => other.repo && sameBranch(other, artifact)
        )
    );
  }

  private traced(
    node: Node,
    context: ShareContext,
    proofs: readonly Decision[]
  ): Decision[] {
    const { close, task, line, cwd } = context;
    const readbacks = this.index.readbacks.consumedBy(node.index, close);
    const exact = readbacks.flatMap(({ artifact }) => {
      const target = this.index.canonical(artifact, line, close);
      return target
        ? [{ ...decided(target, Basis.Trace, Reason.TracedUse) }]
        : [];
    });
    if (exact.length) {
      return distinct(exact);
    }
    const files = (this.exactReadbacks.get(node.index) ?? []).flatMap((sink) =>
      this.index.ownership.sameFence(node.line, sink.line) &&
      node.resultLine !== undefined &&
      node.resultLine <= close
        ? this.index.forCall(sink, close)
        : []
    );
    if (files.length) {
      return this.payment(files, context, Basis.Trace, Reason.TracedUse);
    }
    const writes = (this.provenUses.get(node.index) ?? []).flatMap((sink) => {
      if (!this.index.ownership.sameFence(node.line, sink.line)) {
        return [];
      }
      const direct = this.index
        .forCall(sink, close)
        .filter(({ statusOnly }) => !statusOnly);
      if (direct.length) {
        return direct;
      }
      if (
        sink.operation === Operation.Edit &&
        !sink.failed &&
        this.index.ownership.at(sink.line) === task
      ) {
        return this.index
          .forTask(task, close)
          .filter(
            (write) =>
              write.artifact.kind === ArtifactKind.Branch &&
              write.call.line > sink.line &&
              groupDirectory(sink.cwd ?? cwd, write.cwd)
          );
      }
      return [];
    });
    const supported = this.destinations(writes, context);
    const weighted = proofs.flatMap((proof) => {
      const { recipient } = proof;
      return proof.basis === Basis.Use &&
        !proof.scopeFallback &&
        "id" in recipient
        ? supported
            .filter((candidate) => matches(candidate, recipient))
            .map(({ artifact }) => ({ ...proof, recipient: artifact }))
        : [];
    });
    if (weighted.length) {
      return distinct(weighted);
    }
    const exactRead = this.provenUses
      .get(node.index)
      ?.some((sink) => this.index.forCall(sink, close).length > 0);
    return supported.length &&
      exactRead &&
      proofs.some(({ basis }) => basis === Basis.Trace)
      ? named(supported, Basis.Trace, Reason.TracedUse)
      : [];
  }

  private explicitUse(
    candidate: Destination,
    context: ShareContext,
    proofs: readonly Decision[]
  ): boolean {
    const { line, node } = context;
    if (node?.failed || node?.localPurpose) {
      return false;
    }
    const packet = node && this.index.packet(node, context.close);
    const subjects = [
      ...this.subjects(node, context),
      ...(packet ? [packet] : []),
    ];
    if (subjects.some((target) => matches(candidate, target))) {
      return !candidate.write.statusOnly || candidate.write.receipt <= line;
    }
    return (
      candidate.write.receipt > line &&
      !candidate.write.statusOnly &&
      proofs.some(
        ({ basis, recipient, scopeFallback }) =>
          !scopeFallback &&
          (basis === Basis.Use || basis === Basis.Trace) &&
          "id" in recipient &&
          matches(candidate, recipient)
      )
    );
  }

  private subjects(node: Node | undefined, context: ShareContext): Artifact[] {
    const raw = [
      ...requestSubjects(node),
      ...(node ? this.index.subjects(node, context.close) : []),
      ...this.ciSubjects(context),
    ];
    return [
      ...raw,
      ...raw.flatMap((subject) => {
        const resolved =
          subject.kind === ArtifactKind.PullRequest
            ? this.index.canonical(subject, context.line, context.close)
            : undefined;
        return resolved ? [resolved] : [];
      }),
    ];
  }

  private ciSubjects(context: ShareContext): Artifact[] {
    const run = context.node?.ciRun;
    if (!run) {
      return [];
    }
    const candidates = (this.runs.get(run.id) ?? []).filter(
      ({ proof, line }) =>
        line <= context.close &&
        (!run.repo || proof.run.repo === run.repo) &&
        this.index.ownership.sameFence(context.line, line)
    );
    const targets = new Map(
      candidates.map(({ proof }) => [artifactKey(proof.target), proof.target])
    );
    return targets.size === 1 ? [...targets.values()] : [];
  }

  private preparation(
    candidates: readonly Destination[],
    context: ShareContext,
    proofs: readonly Decision[]
  ): Destination[] {
    const { line, node, task } = context;
    if (
      node?.localPurpose ||
      node?.failed ||
      node?.tool === "write_stdin" ||
      (node && this.reportReadbacks.has(node.index)) ||
      proofs.some(({ reason }) => reason === Reason.Conflict)
    ) {
      return [];
    }
    const pending = candidates.filter(
      ({ write }) => write.receipt >= line && !write.statusOnly
    );
    const edit = node && this.landedMaterial(node, pending, context.close);
    if (edit?.length) {
      return edit;
    }
    const outputs =
      receiptFeatures.prepBranch && this.workspace.branchWork(context)
        ? pending.filter(({ artifact }) => !isDocument(artifact))
        : pending;
    if (!task.assignment) {
      return [];
    }
    const subjects = this.subjects(node, context);
    const foreign =
      subjects.some(
        ({ kind }) =>
          kind === ArtifactKind.PullRequest || kind === ArtifactKind.Branch
      ) &&
      !outputs.some((candidate) =>
        subjects.some((target) => matches(candidate, target))
      );
    if (foreign) {
      return [];
    }
    const bound = outputs.filter((candidate) =>
      boundToAssignment(candidate, context)
    );
    if (bound.length) {
      return bound;
    }
    return this.unboundPreparation(outputs, context, subjects, task.assignment);
  }

  private unboundPreparation(
    outputs: readonly Destination[],
    context: ShareContext,
    subjects: readonly Artifact[],
    assignment: NonNullable<Task["assignment"]>
  ): Destination[] {
    const { cwd, node } = context;
    if (assignment.scheduled) {
      return [];
    }
    const assigned = assignment.output;
    if (
      assigned &&
      (!subjects.length ||
        subjects.some((subject) =>
          assignment.artifacts.some(
            (artifact) => artifactKey(artifact) === artifactKey(subject)
          )
        ))
    ) {
      const owned = outputs.filter(
        ({ artifact }) => artifact.kind === assigned
      );
      if (
        new Set(owned.map(({ artifact }) => artifactKey(artifact))).size === 1
      ) {
        return owned;
      }
    }
    if (
      subjects.some(
        ({ kind }) =>
          kind === ArtifactKind.PullRequest || kind === ArtifactKind.Branch
      )
    ) {
      return [];
    }
    const documents = outputs.filter(
      ({ artifact }) => artifact.kind !== ArtifactKind.Branch
    );
    const sole = new Set(
      documents.map(({ artifact }) => artifactKey(artifact))
    );
    const sources = node?.evidence.paths.length;
    return sole.size === 1 &&
      documents.length === outputs.length &&
      (assignment.planOnly ||
        (!(sources || subjects.length) &&
          documents.some(({ write }) => groupDirectory(cwd, write.cwd))))
      ? documents
      : [];
  }
  private landedMaterial(
    node: Node,
    outputs: readonly Destination[],
    close: number
  ): Destination[] {
    const upload = outputs.filter(
      ({ write }) =>
        write.materialPath &&
        (node.operation === Operation.Edit ||
          node.operation === Operation.Read) &&
        node.resultLine !== undefined &&
        node.resultLine <= write.call.line &&
        node.evidence.paths.includes(write.materialPath)
    );
    return upload.length ? upload : this.landedEdit(node, outputs, close);
  }

  private landedEdit(
    node: Node,
    outputs: readonly Destination[],
    close: number
  ): Destination[] {
    if (
      node.operation !== Operation.Edit ||
      node.resultLine === undefined ||
      node.resultLine > close
    ) {
      return [];
    }
    return outputs.filter(
      ({ artifact, write }) =>
        artifact.kind === ArtifactKind.Branch &&
        (!node.branch || sameBranch(node.branch, artifact)) &&
        node.evidence.paths.some((path) =>
          groupDirectory(dirname(path), write.cwd)
        )
    );
  }
}

const issueCreate = /(?:^|__)create[-_](?:document|issue|feature|ticket)$/i;
const materialOperations = new Set<Operation | undefined>([
  Operation.Read,
  Operation.Lookup,
  Operation.Shell,
]);

function boundToAssignment(
  candidate: Destination,
  context: ShareContext
): boolean {
  const { cwd, node, task } = context;
  const assigned = task.assignment?.artifacts ?? [];
  const explicit = requestSubjects(node);
  if (
    task.assignment?.scheduled &&
    !assigned.some((artifact) => matches(candidate, artifact))
  ) {
    return false;
  }
  const competing = explicit.some(
    (subject) =>
      (subject.kind === ArtifactKind.Branch ||
        subject.kind === ArtifactKind.PullRequest) &&
      !matches(candidate, subject)
  );
  if (competing) {
    return false;
  }
  if (candidate.artifact.kind !== ArtifactKind.Branch) {
    return (
      (node?.operation !== Operation.Read ||
        task.assignment?.planOnly === true) &&
      assigned.some((artifact) => matches(candidate, artifact))
    );
  }
  const branch = node?.branch;
  if (branch && !sameBranch(candidate.artifact, branch)) {
    return false;
  }
  return (
    (node?.operation === Operation.Edit &&
      branch &&
      sameBranch(candidate.artifact, branch) &&
      node.evidence.paths.some((path) =>
        groupDirectory(dirname(path), candidate.write.cwd)
      )) ||
    groupDirectory(cwd, candidate.write.cwd) ||
    assigned.some((artifact) => matches(candidate, artifact)) ||
    node?.evidence.paths.some((path) =>
      groupDirectory(dirname(path), candidate.write.cwd)
    ) === true ||
    (task.assignment?.branch?.artifact.id === candidate.artifact.id &&
      (groupDirectory(cwd, task.assignment.branch.cwd) ||
        (!explicit.length && (!node || node.kind === NodeKind.Answer))))
  );
}

function sameSubjectContinuation(
  artifact: Artifact,
  task: Task,
  proofs: readonly Decision[]
): boolean {
  return (
    task.assignment?.continues === true ||
    task.assignment?.artifacts.some(
      (target) => artifactKey(target) === artifactKey(artifact)
    ) === true ||
    proofs.some(
      ({ reason }) =>
        reason === Reason.ChildDeliverable || reason === Reason.CompleteWitness
    )
  );
}

function compatiblePeer(
  share: TaskShare,
  context: ShareContext,
  wrote: boolean
): Decision[] | undefined {
  const linked = share.linked ?? [];
  if (linked.some(({ reason }) => reason === Reason.Conflict)) {
    return [unknown(Reason.Conflict)];
  }
  if (!wrote && context.node?.operation !== Operation.Edit) {
    const paid = linked.filter(
      ({ recipient }) => recipient.kind !== Remainder.Other
    );
    return paid.length ? paid : undefined;
  }
}

function peerOperation(node: Node): boolean {
  return (
    node.operation === Operation.Launch ||
    node.operation === Operation.Wait ||
    (node.operation === Operation.Status && Boolean(node.threadRefs?.length))
  );
}

function requestSubjects(node: Node | undefined): readonly Artifact[] {
  return node
    ? [
        node.target,
        node.paidPull,
        ...(node.pullTargets ?? []),
        ...node.evidence.artifacts,
      ].filter((target): target is Artifact => target !== undefined)
    : [];
}

function matches(candidate: Destination, target: Artifact): boolean {
  return (
    artifactKey(target) === artifactKey(candidate.artifact) ||
    artifactKey(target) === artifactKey(candidate.write.artifact) ||
    sameBranch(candidate.artifact, target)
  );
}

function sameBranch(left: Artifact, right: Artifact): boolean {
  return (
    left.kind === ArtifactKind.Branch &&
    right.kind === ArtifactKind.Branch &&
    left.id === right.id &&
    (!(left.repo && right.repo) || left.repo === right.repo)
  );
}

function named(
  destinations: readonly Destination[],
  basis: Basis,
  reason: Reason
): Decision[] {
  return distinct(
    destinations.map(({ artifact }) => decided(artifact, basis, reason))
  );
}

function distinct(picks: readonly Decision[]): Decision[] {
  return [
    ...new Map(
      picks.map((pick) => [
        "id" in pick.recipient
          ? artifactKey(pick.recipient)
          : pick.recipient.kind,
        pick,
      ])
    ).values(),
  ];
}
