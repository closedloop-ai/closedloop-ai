import { BackgroundPulls } from "./background-pull.ts";
import {
  branchWriteIntent,
  observeBranchWrite,
  settledBranchCommit,
} from "./branch-writes.ts";
import { ciIntent, ciProof } from "./ci-evidence.ts";
import { commissionedBranch } from "./commissioned-git.ts";
import { DetachedWrites } from "./detached-writes.ts";
import { DocumentApiAction } from "./document-api-call.ts";
import { documentCommentReceipt } from "./document-comment-receipt.ts";
import {
  DocumentFileUse,
  documentFileRead,
  documentVersionBody,
} from "./document-file-use.ts";
import {
  type EffectIntent,
  EffectTracker,
  EffectVerdict,
  effectIntent,
  writeBody,
} from "./effects.ts";
import {
  type Artifact,
  ArtifactKind,
  affirmativeAssignment,
  artifactKey,
  artifactSlug,
  stablePath,
  terms,
} from "./evidence-terms.ts";
import {
  FingerprintRole,
  fingerprints,
  materialDigest,
} from "./fingerprints.ts";
import { FlowIndex } from "./flow-index.ts";
import { GitEffects, type GitProbe } from "./git-effects.ts";
import { applyGitObservation } from "./git-graph-observation.ts";
import {
  type CaptureGraph,
  EdgeKind,
  emptyTerms,
  type Node,
  NodeKind,
  Operation,
} from "./graph-model.ts";
import { bindByPosition } from "./graph-request-ownership.ts";
import { HandbackTrace } from "./handback-evidence.ts";
import {
  explicitFilePath,
  type HandbackTransport,
  handbackReadPath,
  handbackTransport,
  TransportKind,
} from "./handback-transport.ts";
import { LedgerBuilder } from "./ledger.ts";
import {
  type BackgroundEndRecord,
  type CallRecord,
  type ContextRecord,
  ContextRole,
  DiagnosticReason,
  Harness,
  RecordKind,
  type ResultRecord,
  type TranscriptRecord,
} from "./model.ts";
import { commissionedPlanFollowup } from "./plan-followup.ts";
import {
  backgroundPullSource,
  pullMonitorTask,
  reconcilePullTarget,
} from "./pull-call-context.ts";
import { observedPullHeads } from "./pull-head.ts";
import {
  type PullEvidence,
  PullIdentity,
  stoppedPullMonitor,
} from "./pull-identity.ts";
import {
  type PullWrite,
  PullWriteReceiptTracker,
  pullWriteIntent,
  pullWriteTarget,
  shellPoll,
} from "./pull-write-receipts.ts";
import { workerReports } from "./report-material.ts";
import { ReviewReadbacks } from "./review-readbacks.ts";
import { Detector } from "./rules/detectors.ts";
import { completeReadPath, SettledReadUse } from "./rules/settled-read-use.ts";
import { callHandles, resultHandles } from "./shell-handles.ts";
import { localChecklist } from "./task-checklist.ts";
import {
  executableCommand,
  mergeTerms,
  probeCall,
  probeResult,
  sameRoster,
} from "./tool-evidence.ts";
import { wrappedWorkdir } from "./workspace-ledger.ts";
import { type GitOperation, Worktrees } from "./worktree.ts";
import {
  type MutationEvidence,
  mutationEvidence,
  writeObservationKey,
} from "./write-result.ts";

type OpenCall = {
  ci?: ReturnType<typeof ciIntent>;
  pullWrite?: PullWrite;
  shellPoll?: number;
  commitCommand?: true;
  background?: boolean;
  editedPath?: string;
  documentRead?: ReturnType<typeof documentFileRead>;
  versionBody?: string;
  node: Node;
  git?: GitOperation;
  gitWrite: ReturnType<typeof branchWriteIntent>;
  snapshot?: ReturnType<BackgroundPulls["call"]>;
  snapshotSource?: Node["target"];
  pull?: PullEvidence;
  gitProbe?: GitProbe;
  intent: EffectIntent;
  materialDigest?: string;
  materialOwner?: string;
  materialParent?: string;
  monitorTask?: string;
  settledReadPath?: string;
  readPath?: string;
  resultKey?: string;
  transport?: HandbackTransport;
};

function invalidateWrite(node: Node): void {
  node.effect = undefined;
  node.effectVerdict = EffectVerdict.Conflict;
}

export class FlowBuilder {
  private readonly ledger: LedgerBuilder;
  private readonly index = new FlowIndex();
  private readonly nodes: Node[] = [];
  private readonly calls = new Map<string, OpenCall>();
  private readonly launched = new Map<string, Node>();
  private readonly ambiguousReportWorkers = new Set<string>();
  private readonly background = new Map<string, OpenCall | null>();
  private readonly editors = new Map<string, Set<Node>>();
  private readonly worktrees: Worktrees;
  private readonly pullIdentity = new PullIdentity();
  private readonly backgroundPulls = new BackgroundPulls();
  private readonly documentFiles = new DocumentFileUse();
  private readonly gitEffects: GitEffects;
  private readonly settledReads: SettledReadUse | undefined;
  private readonly effects = new EffectTracker();
  private readonly detachedWrites = new DetachedWrites();
  private readonly pullWrites = new PullWriteReceiptTracker();
  private readonly reviewReadbacks = new ReviewReadbacks();
  private readonly handbacks: HandbackTrace;
  private readonly harness: Harness;
  private readonly gapLines: number[] = [];
  private latestLine = 0;
  private turn = 0;
  private scope: Artifact | undefined;
  private localPurpose = false;

  constructor(harness: Harness, detectors: readonly Detector[] = []) {
    this.harness = harness;
    this.ledger = new LedgerBuilder(harness);
    this.handbacks = new HandbackTrace(harness, detectors);
    this.worktrees = new Worktrees(detectors);
    this.gitEffects = new GitEffects(
      detectors.includes(Detector.GitCommitHead)
    );
    if (detectors.includes(Detector.SettledReadUse)) {
      this.settledReads = new SettledReadUse((from, to) =>
        this.handbacks.descendsFrom(from, to)
      );
    }
  }

  observe(record: TranscriptRecord): void {
    this.latestLine = Math.max(this.latestLine, record.line);
    this.ledger.observe(record);
    switch (record.kind) {
      case RecordKind.Thread:
        this.gitEffects.clear();
        this.settledReads?.cut();
        this.pullIdentity.reset();
        this.backgroundPulls.clear();
        this.pullWrites.clear();
        this.reviewReadbacks.clear();
        this.effects.resetStatusReadbacks();
        this.pullIdentity.recordRemote(record.cwd, record.repository);
        this.handbacks.start();
        if (record.resumed) {
          this.detachedWrites.clear();
          this.scope = undefined;
          this.localPurpose = false;
          this.turn += 1;
        }
        break;
      case RecordKind.Compact:
        this.gitEffects.clear();
        this.settledReads?.cut();
        this.index.compact(record.retainedIds);
        this.handbacks.cut();
        this.detachedWrites.clear();
        break;
      case RecordKind.BackgroundEnd:
        this.endBackground(record);
        break;
      case RecordKind.Context:
        this.addContext(record);
        break;
      case RecordKind.Call:
        this.addCall(record);
        break;
      case RecordKind.Result:
        this.addResult(record);
        break;
      case RecordKind.Usage:
        this.handbacks.usage(record);
        break;
      case RecordKind.Diagnostic:
        if (
          record.reason === DiagnosticReason.MalformedJson ||
          record.reason === DiagnosticReason.MalformedRecord ||
          record.reason === DiagnosticReason.TruncatedCompression
        ) {
          this.gapLines.push(record.line);
          this.effects.noteGap();
          this.handbacks.gap();
          this.handbacks.cut();
          this.detachedWrites.clear();
          this.pullIdentity.reset();
          this.backgroundPulls.clear();
          this.pullWrites.clear();
          this.reviewReadbacks.clear();
          this.documentFiles.gap();
          this.gitEffects.clear();
          this.settledReads?.cut();
        }
        break;
      default:
        break;
    }
  }

  noteReadFailure(): void {
    this.gapLines.push(this.latestLine + 1);
    this.effects.noteGap();
    this.handbacks.gap();
    this.settledReads?.cut();
  }

  finish(): CaptureGraph {
    const ledger = this.ledger.finish();
    if (this.harness === Harness.Codex) {
      bindByPosition(this.nodes, ledger.requests, ledger.threads);
    }
    this.documentFiles.apply(this.index.edges);
    const tracedReads = this.settledReads?.edges(this.nodes);
    return {
      ledger,
      nodes: this.nodes,
      edges: tracedReads?.length
        ? [...this.index.edges, ...tracedReads]
        : this.index.edges,
      handbacks: this.handbacks.finish(),
      gapLines: this.gapLines.length ? [...this.gapLines] : undefined,
    };
  }

  private addContext(record: ContextRecord): void {
    const evidence = terms(record.text, record.cwd);
    this.handbacks.context(record);
    const report =
      record.report ??
      (record.role === ContextRole.Handback && record.threadRef
        ? { worker: record.threadRef, text: record.text }
        : undefined);
    const source = report && this.reportLaunch(report.worker);
    if (source && report) {
      this.handbacks.report(source, record, report.worker, report.text);
    }
    this.handbacks.remember(evidence.names);
    switch (record.role) {
      case ContextRole.Setup:
        this.index.excludeSetup(evidence);
        break;
      case ContextRole.Summary:
        this.index.alias(evidence);
        break;
      case ContextRole.Human:
        this.addPrompt(record, evidence);
        break;
      case ContextRole.Assistant:
        this.addAnswer(record, evidence);
        break;
      case ContextRole.Handback:
        this.linkHandback(record, evidence);
        break;
      default:
        break;
    }
  }

  private addPrompt(record: ContextRecord, evidence: Node["evidence"]): void {
    if (injectedPrompt.test(record.text)) {
      return;
    }
    this.handbacks.awaitingAnswer();
    this.handbacks.prompt(record);
    this.settledReads?.cut();
    this.turn += 1;
    const task = affirmativeAssignment(record.text, evidence.artifacts);
    const continued =
      continuation.test(record.text.trim()) &&
      (!task || (this.scope && artifactKey(task) === artifactKey(this.scope)));
    if (task || !continuation.test(record.text.trim())) {
      this.scope = task;
      this.localPurpose =
        !(task || evidence.artifacts.length) &&
        nonArtifactPrompt.test(record.text);
    }
    const node = this.allocateNode(
      record,
      evidence,
      NodeKind.Prompt,
      Buffer.byteLength(record.text)
    );
    node.continuesTask = continued ? true : undefined;
    const prompt = record.text.trim();
    node.bareCommit = bareCommit.test(prompt) ? true : undefined;
    node.followupPlan = commissionedPlanFollowup(prompt, evidence.artifacts);
    if (issueDelivery.test(prompt)) {
      node.assignedOutput = ArtifactKind.Issue;
    } else if (documentDelivery.test(prompt)) {
      node.assignedOutput = ArtifactKind.Document;
    }
    const commission = commissionedBranch(record.text, record.cwd);
    if (commission) {
      node.commissionedBranch = {
        artifact: { kind: ArtifactKind.Branch, id: commission.branch },
        cwd: commission.cwd,
      };
    }
    remember(node, FingerprintRole.Prior, record.text);
  }

  private addAnswer(record: ContextRecord, evidence: Node["evidence"]): void {
    this.handbacks.answer(record.text);
    const node = this.allocateNode(
      record,
      evidence,
      NodeKind.Answer,
      Buffer.byteLength(record.text)
    );
    node.stepId = record.id;
    node.requestId = record.requestId;
    node.answerFinal = record.turnComplete;
    this.index.consume(node);
    this.index.publish(node, evidence, record.id);
    remember(node, FingerprintRole.Source, record.text);
  }

  private linkHandback(
    record: ContextRecord,
    evidence: Node["evidence"]
  ): void {
    const launch = record.threadRef
      ? this.launched.get(record.threadRef)
      : undefined;
    if (launch) {
      launch.produces = mergeTerms(launch.produces, evidence);
      this.index.publish(launch, evidence, record.id);
    }
  }

  private addCall(record: CallRecord): void {
    const probe = probeCall(record, this.pullIdentity);
    const previous = this.calls.get(record.id);
    const intent = effectIntent(record, probe.documentApi);
    const command = executableCommand(record.args.command ?? record.args.cmd);
    const pullWrite = pullWriteIntent(record, command);
    const ci = ciIntent(record, command);
    this.handbacks.call(record, previous !== undefined);
    if (previous) {
      this.reviewReadbacks.call(record, previous.node);
      this.replayCall(previous, record, probe, intent);
      return;
    }
    this.handbacks.awaitingAnswer();
    this.handbacks.remember(
      probe.evidence.names,
      probe.operation !== Operation.Mutate
    );
    const node = this.allocateNode(
      { ...record, cwd: probe.directory },
      probe.evidence,
      NodeKind.Call,
      probe.bytes
    );
    Object.assign(node, {
      executionItem: record.executionItem,
      nestedIn: record.nestedIn,
      ownerLine: this.calls.get(record.nestedIn ?? "")?.node.line,
      operation: pullWrite ? Operation.Mutate : probe.operation,
      commitIntent: probe.commitCommand,
      checklistOpen: localChecklist(record.name, record.args),
      ciRun: ci.watch,
      paidPull: probe.paidPull,
      requestId: record.requestId,
      statusWrite: statusOnly(intent),
      stepId: record.id,
      target: pullWriteTarget(pullWrite) ?? probe.target,
      pullTargets: probe.pullTargets,
      threadRefs: probe.threadRefs,
      tool: record.name,
      workdir: wrappedWorkdir(record.name, record.args, probe.directory),
      ...callHandles(record.name, record.args, record.cwd),
    });
    this.reviewReadbacks.call(record, node);
    this.effects.begin(node, intent);
    this.settledReads?.begin(node, record.parentRecordId);
    this.handbacks.activity(node, record);
    let material: string | undefined;
    if (node.operation === Operation.Mutate) {
      material = this.handbacks.write(node, record);
      if (!material && this.settledReads) {
        material = materialDigest(writeBody(record.args));
      }
    }
    this.calls.set(record.id, {
      commitCommand: probe.commitCommand,
      ci,
      pullWrite,
      shellPoll: shellPoll(record),
      documentRead: documentFileRead(record, probe.operation),
      versionBody: documentVersionBody(record),
      snapshot: this.backgroundPulls.call(record),
      snapshotSource: backgroundPullSource(record, node),
      background: record.args.run_in_background === true,
      editedPath:
        probe.operation === Operation.Edit
          ? explicitFilePath(record)
          : undefined,
      node,
      git: probe.git,
      gitWrite: branchWriteIntent(record.name, command, probe.directory),
      pull: probe.pull,
      gitProbe: this.gitEffects.begin(record, node),
      intent,
      materialDigest: material,
      materialOwner:
        this.settledReads || material ? record.recordId : undefined,
      materialParent: this.settledReads ? record.parentRecordId : undefined,
      monitorTask: pullMonitorTask(record),
      settledReadPath: this.settledReads ? completeReadPath(record) : undefined,
      readPath:
        probe.operation === Operation.Read ||
        probe.operation === Operation.Shell
          ? handbackReadPath(record)
          : undefined,
      transport:
        probe.operation === Operation.Launch
          ? handbackTransport(record)
          : undefined,
    });
    if (
      probe.operation === Operation.Edit ||
      probe.operation === Operation.Mutate
    ) {
      remember(
        node,
        FingerprintRole.Sink,
        writeBody(record.args),
        node.evidence.paths[0]
      );
    }
    this.index.consume(node);
    this.restoreDetachedWrite(record, node);
  }

  private addResult(record: ResultRecord): void {
    this.handbacks.result(record);
    const call = this.calls.get(record.id);
    if (!call) {
      this.detachedWrites.remember(record);
      return;
    }
    const { node, git, intent } = call;
    const result = probeResult(record);
    this.reviewReadbacks.result({ ...record, failed: result.failed }, node);
    this.documentFiles.read(node, call.documentRead, record, result.failed);
    const mutation =
      node.operation === Operation.Mutate
        ? mutationEvidence(record, intent, call.materialDigest !== undefined)
        : undefined;
    if (node.resultLine !== undefined) {
      this.replayResult(call, record, result, mutation);
      return;
    }
    if (!result.failed) {
      this.observePullBinding(call, record);
      this.observePullOutput(call, record);
    }
    this.attachResult(call, record, result, mutation);
    Object.assign(node, resultHandles(record.text, node.failed));
    this.documentFiles.upload(node, call.versionBody);
    this.handbacks.observeMaterial(node, record);
    if (result.failed) {
      return;
    }
    if (call.settledReadPath) {
      this.settledReads?.read(
        node,
        call.settledReadPath,
        record,
        call.materialOwner,
        call.materialParent
      );
    }
    if (node.operation === Operation.Launch) {
      this.recordLaunch(call, result.threadRefs, result.backgroundTask);
    }
    this.observeHandback(call, record, result.evidence.names);
    this.observeWorkerReports(node, record);
    if (
      node.operation === Operation.Read ||
      node.operation === Operation.Lookup
    ) {
      remember(
        node,
        FingerprintRole.Prior,
        result.content,
        node.evidence.paths[0]
      );
    } else if (node.operation === Operation.Shell) {
      remember(
        node,
        FingerprintRole.Source,
        result.content,
        node.evidence.paths[0]
      );
    }
    const paths =
      node.operation === Operation.Read || node.operation === Operation.Edit
        ? node.evidence.paths
        : [];
    node.produces = mergeTerms(result.evidence, {
      artifacts: [],
      names: [],
      paths,
    });
    this.index.publish(node, node.produces, record.recordId);
    if (node.operation === Operation.Edit && node.cwd) {
      const edits = this.editors.get(node.cwd) ?? new Set<Node>();
      edits.add(node);
      this.editors.set(node.cwd, edits);
    }
    if (git) {
      applyGitObservation(node, git, record, {
        worktrees: this.worktrees,
        pullIdentity: this.pullIdentity,
        editors: this.editors,
      });
    }
    observeBranchWrite(node, call.gitWrite, record, this.pullIdentity);
  }

  private replayCall(
    previous: OpenCall,
    record: CallRecord,
    probe: ReturnType<typeof probeCall>,
    intent: EffectIntent
  ): void {
    this.settledReads?.replay(previous.node);
    this.handbacks.replay(previous.node);
    replayPullInvocation(previous, record, probe.paidPull);
    if (
      previous.node.operation === Operation.Mutate &&
      (previous.node.tool !== record.name ||
        JSON.stringify(previous.intent) !== JSON.stringify(intent) ||
        (JSON.stringify(previous.node.target) !==
          JSON.stringify(probe.target) &&
          probe.target))
    ) {
      invalidateWrite(previous.node);
    }
  }

  private replayResult(
    call: OpenCall,
    record: ResultRecord,
    result: ReturnType<typeof probeResult>,
    mutation: MutationEvidence | undefined
  ): void {
    const { node } = call;
    this.settledReads?.replay(node);
    this.handbacks.replay(node);
    const replayedPull = this.pullWrites.replay(call, record);
    reconcileRoster(node, result.agentRoster, result.failed);
    if (call.monitorTask && node.paidPull) {
      const repeated = stoppedPullMonitor(call.monitorTask, record);
      if (
        result.failed ||
        !repeated ||
        artifactKey(repeated) !== artifactKey(node.paidPull)
      ) {
        node.paidPull = undefined;
      }
    }
    if (
      !replayedPull &&
      call.resultKey &&
      mutation &&
      call.resultKey !== writeObservationKey(mutation, result.failed)
    ) {
      invalidateWrite(node);
    }
  }

  private observePullBinding(call: OpenCall, record: ResultRecord): void {
    if (call.pull) {
      this.pullIdentity.observe(call.pull, record);
      reconcilePullTarget(call.node, call.pull, record);
      call.node.pullHeads = observedPullHeads(call.pull, record);
    }
    if (call.monitorTask) {
      call.node.paidPull = stoppedPullMonitor(call.monitorTask, record);
    }
  }

  private observePullOutput(call: OpenCall, result: ResultRecord): void {
    const { node, snapshot, snapshotSource } = call;
    if (snapshotSource) {
      this.backgroundPulls.observe(node.index, snapshotSource, result);
    }
    if (snapshot && this.backgroundPulls.confirms(snapshot, result)) {
      node.target = snapshot.target;
      node.operation = Operation.Lookup;
      this.index.edges.push({
        from: snapshot.node,
        to: node.index,
        kind: EdgeKind.File,
        weight: 1,
      });
    }
  }

  private attachResult(
    call: OpenCall,
    record: ResultRecord,
    result: ReturnType<typeof probeResult>,
    mutation: MutationEvidence | undefined
  ): void {
    const { node } = call;
    Object.assign(node, {
      failed: result.failed,
      launchRoster:
        node.tool?.toLowerCase() === "agent" && !result.failed
          ? result.agentRoster
          : undefined,
      resultLine: record.line,
      resultTime: record.time,
      resultThreadRefs: result.threadRefs,
    });
    this.gitEffects.finish(node, record, call.gitProbe);
    if (call.commitCommand) {
      node.branchCommit = settledBranchCommit(node, record);
    }
    if (record.sourceRecordId && record.sourceRecordId !== call.materialOwner) {
      this.settledReads?.replay(node);
    }
    if (mutation) {
      const materialResult =
        call.materialDigest &&
        (!record.sourceRecordId ||
          record.sourceRecordId === call.materialOwner) &&
        this.handbacks.descendsFrom(record.parentRecordId, call.materialOwner)
          ? record.recordId
          : undefined;
      this.settleWrite(call, mutation, result.failed, materialResult);
    } else if (
      node.effectVerdict !== EffectVerdict.Conflict &&
      !(node.operation === Operation.Lookup && node.pullTargets?.length)
    ) {
      this.effects.observe(node, record, call.intent);
    }
    this.pullWrites.observe(call, record);
    const document = call.intent?.documentApi;
    if (
      document?.action === DocumentApiAction.Comment &&
      !node.failed &&
      node.effectVerdict !== EffectVerdict.Conflict &&
      documentCommentReceipt(record.text, document.identifier)
    ) {
      node.effect = artifactSlug(document.identifier);
      node.effectVerdict = EffectVerdict.Verified;
    }
    if (call.ci) {
      node.ciProofs = ciProof(call.ci, record, node.target ?? node.paidPull);
    }
  }

  private settleWrite(
    call: OpenCall,
    evidence: MutationEvidence,
    failed: boolean,
    materialResult?: string
  ): void {
    if (call.node.effectVerdict !== EffectVerdict.Conflict) {
      this.effects.applyObservation(call.node, evidence, call.intent);
    }
    this.settledReads?.write(
      call.node,
      call.materialDigest,
      evidence.savedDigest,
      materialResult
    );
    this.handbacks.saved(
      call.node,
      call.materialDigest,
      evidence.savedDigest,
      materialResult
    );
    call.resultKey = writeObservationKey(evidence, failed);
  }

  private restoreDetachedWrite(record: CallRecord, node: Node): void {
    const result = this.detachedWrites.take(record);
    const call = this.calls.get(record.id);
    if (!(result && call && node.operation === Operation.Mutate)) {
      return;
    }
    node.resultLine = result.line;
    node.resultTime = result.time;
    node.failed = result.failed;
    this.settleWrite(call, result.effect, result.failed);
    if (!result.failed) {
      node.produces = result.terms;
      this.index.publish(node, result.terms, result.recordId);
      this.handbacks.remember(result.terms.names, false);
    }
  }

  private observeWorkerReports(node: Node, record: ResultRecord): void {
    const reports = workerReports(node, record);
    for (const [worker, body] of reports) {
      const launch = this.reportLaunch(worker);
      if (launch) {
        this.handbacks.report(
          launch,
          { line: record.line, id: record.recordId },
          worker,
          body,
          reports.length === 1 && node.operation === Operation.Wait
            ? node.index
            : undefined
        );
      }
    }
  }

  private reportLaunch(worker: string): Node | undefined {
    if (!this.ambiguousReportWorkers.has(worker)) {
      return this.launched.get(worker);
    }
  }

  private recordLaunch(
    call: OpenCall,
    threads: readonly string[],
    task: string | undefined
  ): void {
    if (call.background && task) {
      const previous = this.background.get(task);
      if (previous) {
        previous.node.launchEnded = undefined;
      }
      this.background.set(task, previous === undefined ? call : null);
    }
    for (const thread of threads) {
      if (this.launched.has(thread)) {
        this.ambiguousReportWorkers.add(thread);
      }
      this.launched.set(thread, call.node);
    }
  }

  private endBackground(record: BackgroundEndRecord): void {
    const call = this.background.get(record.taskId);
    if (!(call && record.time && call.node.resultTime)) {
      return;
    }
    const transport = call.transport;
    const returnedPath = record.path
      ? stablePath(record.path, call.node.cwd)
      : undefined;
    if (
      transport?.kind === TransportKind.File &&
      returnedPath !== transport.path
    ) {
      return;
    }
    if (Date.parse(call.node.resultTime) <= Date.parse(record.time)) {
      call.node.launchEnded ??= record.time;
    }
  }

  private observeHandback(
    call: OpenCall,
    record: ResultRecord,
    names: readonly string[]
  ): void {
    const { executionItem, nestedIn } = call.node;
    if (executionItem && nestedIn && this.calls.get(nestedIn)?.transport) {
      return;
    }
    if (call.editedPath) {
      this.handbacks.overwrite(call.editedPath);
    }
    if (call.transport?.kind === TransportKind.File) {
      this.handbacks.redirect(call.transport.path, call.node, record);
    } else if (call.transport?.kind === TransportKind.Stdout) {
      this.handbacks.deliver(call.node, record, names);
      return;
    } else if (
      call.node.operation === Operation.Read ||
      call.node.operation === Operation.Lookup ||
      call.node.operation === Operation.Shell
    ) {
      if (
        call.readPath &&
        this.handbacks.readRedirect(call.readPath, record, names)
      ) {
        return;
      }
      this.handbacks.read(names, record.line);
    }
    this.handbacks.remember(names, call.node.operation !== Operation.Mutate);
  }

  private allocateNode(
    record: CallRecord | ContextRecord,
    evidence: Node["evidence"],
    kind: NodeKind,
    bytes: number
  ): Node {
    const node: Node = {
      branch: this.worktrees.branch(
        record.cwd,
        this.pullIdentity.repositoryAt(record.cwd)
      ),
      bytes,
      cwd: record.cwd,
      kind,
      evidence,
      index: this.nodes.length,
      line: record.line,
      itemWatermark: record.itemWatermark,
      localPurpose: this.localPurpose,
      produces: emptyTerms(),
      scope: this.scope,
      time: record.time,
      turn: this.turn,
    };
    this.nodes.push(node);
    return node;
  }
}

export async function buildFlow(
  records: AsyncIterable<TranscriptRecord> | Iterable<TranscriptRecord>,
  harness: Harness,
  detectors: readonly Detector[] = []
): Promise<CaptureGraph> {
  const builder = new FlowBuilder(harness, detectors);
  for await (const record of records) {
    builder.observe(record);
  }
  return builder.finish();
}

const issueDelivery =
  /^(?:please )?(?:create|file|open|draft|write) (?:an? |the )?(?:issue|ticket)\b/i;
const documentDelivery =
  /^(?:please )?(?:create|publish|draft|write) (?:an? |the )?(?:(?:implementation )?plan|document)\b/i;
const bareCommit = /^(?:please )?commit it[.!]?$/i;
const continuation =
  /^(?:continue|go ahead|yes|proceed|and\b|also\b|keep going|do it|okay|ok)\b/i;
const injectedPrompt =
  /^\s*(?:# AGENTS\.md instructions|<environment_context>|<system-reminder>|<user_shell_command>|<subagent_notification>|<permissions instructions>|<collaboration_mode>|<skill>)/i;

function remember(
  node: Node,
  role: FingerprintRole,
  body: string | undefined,
  path?: string
): void {
  if (!body) {
    return;
  }
  const windows = fingerprints(body);
  if (windows.length) {
    node.fingerprints ??= [];
    node.fingerprints.push({ role, windows, path });
  }
}

const nonArtifactPrompt =
  /^(?:\s*)(?:thanks?\b|hello[.! ]|hi[.! ]|good (?:morning|night)\b|what (?:time|day|date) is|how (?:are you|does the app work)|translate\b|calculate\b|tell me a joke\b)/i;

function reconcileRoster(
  node: Node,
  later: readonly string[] | null | undefined,
  failed: boolean
): void {
  const previous = node.launchRoster;
  if (
    previous &&
    (failed || later === null || (later && !sameRoster(previous, later)))
  ) {
    node.launchRoster = null;
  }
}

function statusOnly(intent: EffectIntent): true | undefined {
  if (
    intent.status &&
    !intent.bodyHash &&
    intent.previousStatus !== intent.status
  ) {
    return true;
  }
}

function replayPullInvocation(
  call: OpenCall,
  record: CallRecord,
  read: Artifact | undefined
): void {
  if (call.monitorTask) {
    if (call.monitorTask !== pullMonitorTask(record)) {
      call.monitorTask = undefined;
      call.node.paidPull = undefined;
    }
  } else if (
    call.node.paidPull &&
    (!read || artifactKey(call.node.paidPull) !== artifactKey(read))
  ) {
    call.node.paidPull = undefined;
  }
}
