import { dirname, isAbsolute, resolve, sep } from "node:path";
import { DirectoryJoin } from "./directory-join.ts";
import { classifyE5, paidGroups } from "./e5-signal.ts";
import { type Artifact, ArtifactKind, artifactKey } from "./evidence-terms.ts";
import { type ExternalWrite, externalBranch } from "./external-writes.ts";
import {
  type CaptureGraph,
  type Node,
  NodeKind,
  Operation,
} from "./graph-model.ts";
import { clearlyFor, namesBranch, noForeignRead } from "./last-write-reads.ts";
import {
  type Features,
  type LedgerScope,
  ledgerScope,
  receiptFeatures,
  scopeFeatures,
} from "./ledger-scope.ts";
import { capturedDirectory } from "./pull-identity.ts";
import { Basis, type Decision, decided, Reason } from "./recipient.ts";
import { wrapperSourceLimit } from "./segment-wrapper-native.ts";
import { analyzeWrapper } from "./segment-wrapper-parser.ts";
import type { Task } from "./task-ownership.ts";
import type { TaskWrite, TaskWrites } from "./task-writes.ts";
import { str } from "./transcript-fields.ts";

type LedgerShare = {
  line: number;
  close: number;
  task: Task;
  node?: Node;
  cwd?: string;
};

export class WorkspaceLedger {
  private readonly calls: readonly Node[];
  private readonly firstCode: number;
  private readonly children = new Map<string, Node[]>();
  private readonly cells = new Map<string, Node>();
  private readonly sessions = new Map<number, Node>();
  private readonly index: TaskWrites;
  private readonly features: Features | undefined;
  private readonly external: readonly ExternalWrite[] | undefined;
  private readonly join: DirectoryJoin;

  constructor(
    graph: CaptureGraph,
    index: TaskWrites,
    scope: LedgerScope = ledgerScope,
    external?: readonly ExternalWrite[]
  ) {
    this.external = external;
    this.index = index;
    this.features = scopeFeatures[scope];
    this.calls = graph.nodes
      .filter(({ kind }) => kind === NodeKind.Call)
      .sort((a, b) => a.line - b.line || a.index - b.index);
    this.firstCode =
      this.calls.find(codeWork)?.line ?? Number.POSITIVE_INFINITY;
    this.join = new DirectoryJoin(this.calls, index);
    for (const call of this.calls) {
      if (call.cellId) {
        this.cells.set(call.cellId, call);
      }
      if (call.shellSession) {
        this.sessions.set(call.shellSession, call);
      }
      if (call.nestedIn) {
        const nested = this.children.get(call.nestedIn) ?? [];
        nested.push(call);
        this.children.set(call.nestedIn, nested);
      }
    }
  }

  static of(
    graph: CaptureGraph,
    index: TaskWrites,
    external?: readonly ExternalWrite[]
  ): WorkspaceLedger {
    return new WorkspaceLedger(graph, index, ledgerScope, external);
  }

  pay(share: LedgerShare): Decision[] | undefined {
    const features = this.features;
    if (!features?.join) {
      return;
    }
    const call = this.supplier(share, features);
    if (call && features.identity) {
      const identified = this.identified(call, share.close);
      if (identified) {
        return identified.length ? identified : undefined;
      }
    }
    if (call && features.documentFirst && namesDocument(call)) {
      return;
    }
    if (
      (call?.checkedCommit || call?.commitCheck) &&
      features.commitCheckGuard
    ) {
      return;
    }
    let directory = features.taskWorkspace ? share.cwd : undefined;
    if (call) {
      directory = this.directory(call, features);
    }
    if (!directory || (features.chatOnlyGuard && this.chatOnly(share))) {
      return;
    }
    const root = this.joined(directory, share.close, features);
    return (
      (features.assignedDocument && this.assigned(root, share)) ||
      this.worktree(root, share, features, call, root !== directory)
    );
  }

  branchWork(share: LedgerShare): boolean {
    const features = this.features;
    const call = features && this.supplier(share, features);
    const used = call && features && this.directory(call, features);
    const directory = used && this.joined(used, share.close, features);
    if (directory && features) {
      const { branches, last } = this.tally(
        directory,
        share,
        features,
        directory !== used
      );
      if (branches.size === 1 && last >= share.line) {
        return true;
      }
    }
    return Boolean(features?.prepIdentity && this.identityTied(call, share));
  }

  private identityTied(call: Node | undefined, share: LedgerShare): boolean {
    const last = new Map<string, { branch: Artifact; receipt: number }>();
    for (const write of this.index.ledgerWrites(share.close)) {
      const artifact = this.index.canonical(
        write.artifact,
        write.call.line,
        share.close
      );
      if (artifact?.kind === ArtifactKind.Branch) {
        const seen = last.get(artifact.id);
        last.set(artifact.id, {
          branch: seen?.branch.repo ? seen.branch : artifact,
          receipt: Math.max(seen?.receipt ?? -1, write.receipt),
        });
      }
    }
    const tied = [...last.values()].filter(({ branch }) =>
      clearlyFor(call, this.calls, branch, [], share.close)
    );
    const [only, ...rest] = tied;
    return Boolean(
      only &&
        !rest.length &&
        (this.features?.lastWriteReads ||
          this.features?.lastWriteBroad ||
          this.features?.lastWriteObjects ||
          only.receipt >= share.line)
    );
  }

  private chatOnly(share: LedgerShare): boolean {
    if (!this.index.complete(share.task, share.close)) {
      return false;
    }
    return !this.calls.some(
      (call) =>
        this.index.ownership.at(call.ownerLine ?? call.line) === share.task
    );
  }

  private committed(
    directory: string,
    share: LedgerShare,
    features: Features
  ): { branch: Artifact; line: number }[] {
    return this.calls.flatMap((call) => {
      const origin = call.commitCall ? call : this.starter(call);
      const line = call.resultLine ?? call.line;
      if (
        !(call.printedBranch && origin?.commitCall) ||
        line > share.close ||
        !(
          features.crossProcess ||
          this.index.ownership.at(origin.line).process === share.task.process
        ) ||
        !groupDirectory(this.directory(origin, features), directory) ||
        !this.index.sameCheckout(
          Math.min(share.line, line),
          Math.max(share.line, line)
        )
      ) {
        return [];
      }
      return [
        { branch: { kind: ArtifactKind.Branch, id: call.printedBranch }, line },
      ];
    });
  }

  private starter(call: Node): Node | undefined {
    const origin = call.waitCell
      ? this.cells.get(call.waitCell)
      : this.sessions.get(call.pollSession ?? -1);
    return origin === call ? undefined : origin;
  }

  private joined(
    directory: string,
    close: number,
    features: Features | undefined
  ): string {
    return features?.depthJoin ? this.join.root(directory, close) : directory;
  }

  private assigned(
    directory: string,
    share: LedgerShare
  ): Decision[] | undefined {
    const named = (share.task.assignment?.artifacts ?? []).filter(
      ({ kind }) =>
        kind === ArtifactKind.Document || kind === ArtifactKind.Issue
    );
    const [only, ...rest] = named;
    if (!only || rest.length) {
      return;
    }
    const written = this.index
      .ledgerWrites(share.close)
      .some(
        (write) =>
          artifactKey(write.artifact) === artifactKey(only) &&
          !write.statusOnly &&
          write.receipt >= share.line &&
          groupDirectory(directory, write.cwd)
      );
    return written
      ? [decided(only, Basis.Trace, Reason.WorkspaceIdentity)]
      : undefined;
  }

  private directory(call: Node, features: Features): string | undefined {
    if (call.workdir === null) {
      return;
    }
    if (features.cdJoin && call.chainDirectory) {
      return call.chainDirectory;
    }
    if (call.workdir !== undefined || !features.dirResolve) {
      return call.workdir ?? call.cwd;
    }
    const starter = call.waitCell
      ? this.cells.get(call.waitCell)
      : this.sessions.get(call.pollSession ?? -1);
    const origin =
      starter && starter !== call && starter.workdir !== null
        ? (features.cdJoin && starter.chainDirectory) ||
          (starter.workdir ?? starter.cwd)
        : undefined;
    return this.editRoot(call) ?? origin ?? call.cwd;
  }

  private editRoot(call: Node): string | undefined {
    const edits = [
      call,
      ...(this.children.get(call.stepId ?? "") ?? []),
    ].filter((node) => node.operation === Operation.Edit);
    const directories = this.index.workspaceDirectories();
    const roots = new Set(
      edits.flatMap(({ evidence }) =>
        evidence.paths.flatMap((path) => {
          const root = directories
            .filter((directory) => path.startsWith(directory + sep))
            .sort((a, b) => b.length - a.length)[0];
          return root ? [root] : [];
        })
      )
    );
    const [only, ...rest] = roots;
    return rest.length ? undefined : only;
  }

  private worktree(
    directory: string,
    share: LedgerShare,
    features: Features,
    call?: Node,
    exact?: boolean
  ): Decision[] | undefined {
    const { branches, documents, last, lastBody, other, roots, pushes } =
      this.tally(directory, share, features, exact);
    const named = [...branches.values()].filter(
      (artifact) =>
        artifact.repo ||
        ![...branches.values()].some(
          (sibling) => sibling.repo && sibling.id === artifact.id
        )
    );
    const [only, ...rest] = named;
    const early =
      documents.size &&
      share.line <= lastBody &&
      (!features.documentPhaseEarly || share.line < this.firstCode);
    if (
      features.planPhaseNoBranch &&
      !named.length &&
      early &&
      this.planFamily(share, features)
    ) {
      return this.planDocuments([...documents.values()], share, features);
    }
    if (!named.length && this.external?.length) {
      return this.externalJoin(directory, share, call);
    }
    if (features.documentPhase && only && !rest.length && early) {
      return [...documents.values()].map((document) =>
        decided(document, Basis.Trace, Reason.WorkspaceWrite)
      );
    }
    if (features.orderedJoin && rest.length) {
      return (
        (features.evenSplit &&
          this.splitBranches(named, pushes, share, call, [
            directory,
            ...roots,
          ])) ||
        orderedJoin(pushes, share.line)
      );
    }
    if (
      !only ||
      rest.length ||
      (features.lastWrite && share.line > last) ||
      (features.strict && other) ||
      (share.line > last &&
        this.afterLastDeclined(call, only, [directory, ...roots], share))
    ) {
      return;
    }
    return [decided(only, Basis.Trace, Reason.WorkspaceWrite)];
  }

  private planFamily(share: LedgerShare, features: Features): boolean {
    if (!features.planPhaseBranchFamily) {
      return true;
    }
    const writes = this.index
      .ledgerWrites(share.close)
      .filter(({ artifact }) => artifact.kind === ArtifactKind.Branch);
    if (
      !(writes.some(({ artifact }) => artifact.repo) || this.external?.length)
    ) {
      return false;
    }
    const first = Math.min(...writes.map(({ receipt }) => receipt));
    if (share.line >= first) {
      return false;
    }
    if (!features.planPhaseWorktreePath) {
      return true;
    }
    const roots = writes.flatMap(({ cwd }) => (cwd ? [cwd] : []));
    const inside = (path: string) =>
      roots.some((root) => path === root || path.startsWith(root + sep));
    return !this.calls.some(
      (call) =>
        call.line < share.line &&
        [...call.evidence.paths, ...(call.commandPaths ?? [])].some(inside)
    );
  }

  private externalJoin(
    directory: string,
    share: LedgerShare,
    call: Node | undefined
  ): Decision[] | undefined {
    const outside = externalBranch(this.external, directory);
    if (!outside) {
      return;
    }
    const time = share.node?.time ?? call?.time;
    const after = time !== undefined && time > outside.last;
    if (
      after &&
      (this.features?.lastWrite ||
        this.afterLastDeclined(call, outside.branch, [directory], share))
    ) {
      return;
    }
    return [decided(outside.branch, Basis.Trace, Reason.WorkspaceWrite)];
  }

  private afterLastDeclined(
    call: Node | undefined,
    branch: Artifact,
    directories: readonly string[],
    share: LedgerShare
  ): boolean {
    const features = this.features;
    const extra = features?.commandPaths ? resolvedPaths(call) : [];
    if (features?.lastWriteObjects) {
      if (
        features.e5Signal &&
        clearlyFor(call, this.calls, branch, directories, share.close, true)
      ) {
        return false;
      }
      const declined =
        this.packetHeld(call, directories, share.close, features) ||
        !noForeignRead(
          call,
          this.calls,
          branch,
          directories,
          share.close,
          [],
          false
        );
      return (
        declined ||
        Boolean(
          features.e5Signal &&
            this.signalDeclined(call, branch, directories, share, features)
        )
      );
    }
    if (features?.lastWriteBroad) {
      return !noForeignRead(
        call,
        this.calls,
        branch,
        directories,
        share.close,
        extra
      );
    }
    return Boolean(
      features?.lastWriteReads &&
        !clearlyFor(
          call,
          this.calls,
          branch,
          directories,
          share.close,
          features.lastWriteWorkdir,
          extra
        )
    );
  }

  private packetHeld(
    call: Node | undefined,
    directories: readonly string[],
    close: number,
    features: Features
  ): boolean {
    const folder =
      features.reviewPacketHold && call
        ? this.index.packetFolder(call, close)
        : undefined;
    return Boolean(
      folder && !directories.some((root) => insideDirectory(folder, root))
    );
  }

  private signalDeclined(
    call: Node | undefined,
    branch: Artifact,
    directories: readonly string[],
    share: LedgerShare,
    features: Features
  ): boolean {
    const verdict = classifyE5({
      call,
      starter: call && this.starter(call),
      calls: this.calls,
      branch,
      directories,
      close: share.close,
    });
    return !paidGroups(Boolean(features.e5SignalFiles)).has(verdict.group);
  }

  private splitBranches(
    named: readonly Artifact[],
    pushes: readonly { branch: Artifact; receipt: number; proof?: true }[],
    share: LedgerShare,
    call: Node | undefined,
    directories: readonly string[]
  ): Decision[] | undefined {
    const headed = new Set(
      this.calls.flatMap(({ pullHeads }) =>
        (pullHeads ?? []).map(({ branch }) => branch)
      )
    );
    const pushed = (branch: Artifact) =>
      pushes.filter(
        (push) =>
          push.branch.id === branch.id && (!push.proof || headed.has(branch.id))
      );
    const candidates = named
      .filter((branch) => pushed(branch).length)
      .sort((a, b) => artifactKey(a).localeCompare(artifactKey(b)));
    if (candidates.length < 2) {
      return;
    }
    if (pushes.some(({ receipt }) => receipt >= share.line)) {
      return;
    }
    const group = candidates.filter(
      (branch) => !this.afterLastDeclined(call, branch, directories, share)
    );
    const finer = group.filter(
      (branch) =>
        namesBranch(call, this.calls, branch, share.close) ||
        requestNames(share.task, branch)
    );
    const paid = finer.length ? finer : group;
    if (!paid.length) {
      return;
    }
    return paid.map((branch) =>
      decided(
        branch,
        Basis.Trace,
        paid.length > 1 ? Reason.WorkspaceSplit : Reason.WorkspaceWrite
      )
    );
  }

  private planDocuments(
    documents: readonly Artifact[],
    share: LedgerShare,
    features: Features
  ): Decision[] | undefined {
    if (documents.length === 1) {
      return documents.map((document) =>
        decided(document, Basis.Trace, Reason.WorkspaceWrite)
      );
    }
    return features.evenSplit
      ? this.splitDocuments(documents, share)
      : undefined;
  }

  private splitDocuments(
    documents: readonly Artifact[],
    share: LedgerShare
  ): Decision[] {
    const assigned = new Set(
      (share.task.assignment?.artifacts ?? []).map(artifactKey)
    );
    const finer = documents.filter((document) =>
      assigned.has(artifactKey(document))
    );
    const paid = (finer.length ? finer : [...documents]).sort((a, b) =>
      artifactKey(a).localeCompare(artifactKey(b))
    );
    return paid.map((document) =>
      decided(
        document,
        Basis.Trace,
        paid.length > 1 ? Reason.WorkspaceSplit : Reason.WorkspaceWrite
      )
    );
  }

  private tally(
    directory: string,
    share: LedgerShare,
    features: Features,
    exact?: boolean
  ) {
    const branches = new Map<string, Artifact>();
    const documents = new Map<string, Artifact>();
    let last = Number.NEGATIVE_INFINITY;
    let lastBody = Number.NEGATIVE_INFINITY;
    let other = false;
    const roots = new Set<string>();
    const pushes: { branch: Artifact; receipt: number; proof?: true }[] = [];
    for (const write of this.workspaceWrites(directory, share.close, exact)) {
      const artifact = this.index.canonical(
        write.artifact,
        write.call.line,
        share.close
      );
      if (
        !(
          artifact &&
          (features.crossProcess ||
            write.task.process === share.task.process) &&
          this.fenced(share, write.receipt, directory, artifact, features)
        )
      ) {
        continue;
      }
      if (artifact.kind === ArtifactKind.Branch) {
        branches.set(artifactKey(artifact), artifact);
        last = Math.max(last, write.receipt);
        if (write.push && artifact.repo) {
          pushes.push({
            branch: artifact,
            receipt: write.receipt,
            ...(write.proof && { proof: write.proof }),
          });
        }
        if (write.cwd) {
          roots.add(write.cwd);
        }
        continue;
      }
      other = true;
      if (bodyWrite(artifact, write.statusOnly)) {
        documents.set(artifactKey(artifact), artifact);
        lastBody = Math.max(lastBody, write.receipt);
      }
    }
    if (features.commitIdentity) {
      for (const commit of this.committed(directory, share, features)) {
        branches.set(artifactKey(commit.branch), commit.branch);
        last = Math.max(last, commit.line);
      }
    }
    pushes.sort((a, b) => a.receipt - b.receipt);
    return { branches, documents, last, lastBody, other, roots, pushes };
  }

  private workspaceWrites(
    directory: string,
    close: number,
    exact?: boolean
  ): readonly TaskWrite[] {
    const writes = this.index.forWorkspace(directory, close);
    return exact ? writes.filter(({ cwd }) => cwd === directory) : writes;
  }

  private fenced(
    { line, close }: LedgerShare,
    receipt: number,
    directory: string,
    artifact: Artifact,
    features: Features
  ): boolean {
    const left = Math.min(line, receipt);
    const right = Math.max(line, receipt);
    if (!features.orderedJoin) {
      return this.index.sameCheckout(left, right);
    }
    return this.index.sameDirectoryCheckout(
      left,
      right,
      directory,
      artifact.kind === ArtifactKind.Branch ? artifact.id : undefined,
      features.depthJoin ? this.join.covers(directory, close) : undefined
    );
  }

  private identified(call: Node, close: number): Decision[] | undefined {
    const family = [call, ...(this.children.get(call.stepId ?? "") ?? [])];
    const keys = new Set(
      family
        .flatMap(({ target, effect }) => [target, effect])
        .filter((artifact): artifact is Artifact => identityKind(artifact))
        .map(artifactKey)
    );
    const paths = new Set(family.flatMap(({ evidence }) => evidence.paths));
    const writes = this.index
      .ledgerWrites(close)
      .filter(
        (write) =>
          keys.has(artifactKey(write.artifact)) ||
          (write.materialPath !== undefined && paths.has(write.materialPath))
      );
    if (!(keys.size || writes.length)) {
      return;
    }
    const paid = new Map<string, Artifact>();
    for (const write of writes) {
      const artifact = this.index.canonical(
        write.artifact,
        write.call.line,
        close
      );
      if (artifact) {
        paid.set(artifactKey(artifact), artifact);
      }
    }
    return [...paid.values()].map((artifact) =>
      decided(artifact, Basis.Trace, Reason.WorkspaceIdentity)
    );
  }

  private supplier(share: LedgerShare, features: Features): Node | undefined {
    const { node, line, task, close } = share;
    if (node?.kind === NodeKind.Call) {
      return node;
    }
    const fence = features.crossTask ? undefined : task;
    return (
      this.preceding(line, task, fence) ??
      (features.taskWorkspace
        ? this.following(line, task, close, fence)
        : undefined)
    );
  }

  private following(
    line: number,
    task: Task,
    close: number,
    fence?: Task
  ): Node | undefined {
    for (const call of this.calls) {
      if (call.line <= line) {
        continue;
      }
      const owner = this.index.ownership.at(call.ownerLine ?? call.line);
      if (owner.process === task.process) {
        return (!fence || owner === fence) && call.line <= close
          ? call
          : undefined;
      }
    }
  }

  private preceding(line: number, task: Task, fence?: Task): Node | undefined {
    let index = this.calls.findLastIndex((call) => call.line < line);
    for (; index >= 0; index -= 1) {
      const call = this.calls[index];
      const owner =
        call && this.index.ownership.at(call.ownerLine ?? call.line);
      if (owner?.process === task.process) {
        return !fence || owner === fence ? call : undefined;
      }
    }
  }
}

export function workspaceFallback(decision: Decision): boolean {
  if (
    receiptFeatures.chatOnlyGuard &&
    decision.reason === Reason.ClosedBeforeCommit
  ) {
    return false;
  }
  return (
    receiptFeatures.gapJoin === true ||
    (decision.reason !== Reason.MissingLaunch &&
      decision.reason !== Reason.UnverifiedEffect)
  );
}

export function wrappedWorkdir(
  name: string | undefined,
  args: Record<string, unknown>,
  cwd: string | undefined
): string | null | undefined {
  const source = name === "exec" ? str(args.raw) : undefined;
  if (!source?.includes(shellTool)) {
    return;
  }
  if (source.length > wrapperSourceLimit) {
    return null;
  }
  const shells = analyzeWrapper(source).calls.filter(
    (call) => call.name === shellTool
  );
  if (shells.length !== source.split(`${shellTool}(`).length - 1) {
    return null;
  }
  const directories = new Set(
    shells.map(
      ({ args: shell }) => capturedDirectory(str(shell.workdir)) ?? cwd
    )
  );
  const [only, ...rest] = directories;
  return rest.length || !only ? null : only;
}

function resolvedPaths(call: Node | undefined): string[] {
  const base = typeof call?.workdir === "string" ? call.workdir : call?.cwd;
  return (call?.commandPaths ?? []).flatMap((path) => {
    if (isAbsolute(path)) {
      return [path];
    }
    return base ? [resolve(base, path)] : [];
  });
}

function codeWork(call: Node): boolean {
  return Boolean(
    call.commitCall ||
      call.branchPublication ||
      (call.operation === Operation.Edit &&
        call.evidence.paths.some((path) => !path.endsWith(".md")))
  );
}

function namesDocument({ target, effect }: Node): boolean {
  return [target, effect].some(
    (artifact) =>
      artifact?.kind === ArtifactKind.Document ||
      artifact?.kind === ArtifactKind.Issue
  );
}

export function groupDirectory(used?: string, written?: string): boolean {
  return Boolean(
    used &&
      written &&
      (used === written ||
        (dirname(used) === written && used.startsWith(written + sep)))
  );
}

function identityKind(artifact: Artifact | undefined): boolean {
  return (
    artifact?.kind === ArtifactKind.Document ||
    artifact?.kind === ArtifactKind.Issue ||
    artifact?.kind === ArtifactKind.PullRequest
  );
}

const shellTool = "exec_command";

function bodyWrite(artifact: Artifact, statusOnly?: true): boolean {
  return (
    !statusOnly &&
    (artifact.kind === ArtifactKind.Document ||
      artifact.kind === ArtifactKind.Issue)
  );
}

function requestNames(task: Task, branch: Artifact): boolean {
  const assignment = task.assignment;
  return Boolean(
    assignment?.branch?.artifact.id === branch.id ||
      assignment?.artifacts.some(
        ({ kind, id }) => kind === ArtifactKind.Branch && id === branch.id
      )
  );
}

function orderedJoin(
  pushes: readonly { branch: Artifact; receipt: number }[],
  line: number
): Decision[] | undefined {
  const next = pushes.find(({ receipt }) => receipt >= line);
  return next
    ? [decided(next.branch, Basis.Trace, Reason.WorkspaceWrite)]
    : undefined;
}

function insideDirectory(path: string, directory: string): boolean {
  return path === directory || path.startsWith(directory + sep);
}
