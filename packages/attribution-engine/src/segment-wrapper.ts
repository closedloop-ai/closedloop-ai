import { literalCommitDirectory } from "./branch-writes.ts";
import { DocumentApiAction, documentApiCall } from "./document-api-call.ts";
import { documentCommentReceipt } from "./document-comment-receipt.ts";
import { shellBody } from "./git-command.ts";
import { printedCommit } from "./git-effects.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import { RecordKind } from "./model.ts";
import {
  agreed,
  postedWriteIntent,
  postedWriteReceipt,
  readsPullComments,
} from "./posted-pull-writes.ts";
import { issueCommentEdit, issueCommentEditReceipt } from "./pull-comment.ts";
import { observedPullHeads } from "./pull-head.ts";
import { PullIdentity } from "./pull-identity.ts";
import {
  SegmentKind as Kind,
  type SegmentEvent,
  unique,
} from "./segment-events.ts";
import { type Fields, SegmentOperations } from "./segment-operations.ts";
import { namedBranchValue } from "./segment-prompts.ts";
import { versionedPlanReceipt } from "./segment-receipts.ts";
import {
  NativeWrapperPublications,
  wrapperOutputLimit,
  wrapperOutputPieces,
  wrapperSourceLimit,
} from "./segment-wrapper-native.ts";
import {
  analyzeWrapper,
  literalShellCommands,
} from "./segment-wrapper-parser.ts";
import { shellSegments } from "./shell-segments.ts";
import { decode, integer, items, object, str } from "./transcript-fields.ts";
import { WrappedPublications } from "./wrapped-publications.ts";

type Wrapper = {
  line: number;
  turn: number;
  cwd?: string;
  source: string;
  result?: { line: number; outputs: string[] };
};
type Operation = {
  line: number;
  item: Wrapper;
  index: number;
  name: string;
  args: Fields;
  output?: string;
};

export class SegmentWrappers {
  private readonly wrappers = new Map<string, Wrapper>();
  private readonly conflicts = new Set<string>();
  private readonly native: NativeWrapperPublications;

  constructor(repositoryAt: (directory?: string) => string | undefined) {
    this.native = new NativeWrapperPublications(repositoryAt);
  }

  observe(
    payload: Fields,
    line: number,
    turn: number,
    cwd?: string,
    nativeOwned = true
  ): void {
    if (nativeOwned) {
      this.native.observe(payload, line, turn, cwd);
    }
    const id = str(payload.call_id);
    if (!id || this.conflicts.has(id)) {
      return;
    }
    if (payload.type === "custom_tool_call" && payload.name === "exec") {
      const source = str(payload.input);
      if (
        !source ||
        source.length > wrapperSourceLimit ||
        !(
          relevant.test(source) ||
          (receiptFeatures.provenPush && provenRelevant.test(source))
        )
      ) {
        return;
      }
      if (this.wrappers.has(id)) {
        this.wrappers.delete(id);
        this.conflicts.add(id);
        return;
      }
      this.wrappers.set(id, { line, turn, cwd, source });
    } else if (payload.type === "custom_tool_call_output") {
      const wrapper = this.wrappers.get(id);
      if (!wrapper) {
        return;
      }
      if (wrapper.result) {
        this.wrappers.delete(id);
        this.conflicts.add(id);
        return;
      }
      const outputs = wrapperOutputPieces(payload.output);
      if (outputs?.every((piece) => piece.length <= wrapperOutputLimit)) {
        wrapper.result = { line, outputs };
      } else {
        this.wrappers.delete(id);
        this.conflicts.add(id);
      }
    }
  }

  cutNative(): void {
    this.native.cut();
  }

  context(id: string): Pick<Wrapper, "line" | "turn" | "cwd"> | undefined {
    return this.wrappers.get(id);
  }

  finish(): SegmentEvent[] {
    const events: SegmentEvent[] = [];
    const operations: Operation[] = [];
    const tracker = new SegmentOperations((event) => events.push(event));
    for (const wrapper of this.wrappers.values()) {
      if (wrapper.result) {
        extract(wrapper, wrapper.result, events, operations);
      }
    }
    operations.sort(
      (a, b) =>
        a.line - b.line || a.item.line - b.item.line || a.index - b.index
    );
    const publications = new WrappedPublications((event) => events.push(event));
    for (const operation of operations) {
      observeOperation(tracker, operation, events);
      if (operation.output !== undefined) {
        publications.observe(operation, operation.output);
      }
    }
    if (receiptFeatures.prWriteReceipts) {
      for (const wrapper of this.wrappers.values()) {
        postedWrapperWrite(wrapper, events);
      }
    }
    return [...events, ...this.native.finish()].filter(({ kind }) =>
      acceptedEvents.has(kind)
    );
  }
}

function extract(
  wrapper: Wrapper,
  result: NonNullable<Wrapper["result"]>,
  events: SegmentEvent[],
  operations: Operation[]
): void {
  const { calls, emissions, emittedSources, opaque } = analyzeWrapper(
    wrapper.source
  );
  if (!calls.length || opaque) {
    return;
  }
  let outputs = result.outputs;
  if (
    outputs.length === emissions.length + 1 &&
    metadata.test(outputs[0] ?? "")
  ) {
    outputs = outputs.slice(1);
  }
  const accepted = proofByOperation(emissions, outputs);
  for (const item of calls) {
    if (!acceptedTool.test(item.name)) {
      continue;
    }
    const output = accepted.get(item.index);
    if (item.name !== "create_goal") {
      operations.push({ ...item, line: wrapper.line, item: wrapper });
    }
    if (output !== undefined) {
      operations.push({ ...item, line: result.line, item: wrapper, output });
    }
  }
  const creates = calls.filter(({ name }) => name === createDocument);
  const creation = creates.length === 1 ? creates[0] : undefined;
  const target =
    creation && emittedPlan(creation.index, emittedSources, outputs);
  if (target) {
    events.push({
      line: result.line,
      call: wrapper.line,
      callTurn: wrapper.turn,
      cwd: wrapper.cwd,
      kind: Kind.DocumentCreate,
      verified: true,
      targets: [target],
    });
  }
}

function postedWrapperWrite(wrapper: Wrapper, events: SegmentEvent[]): void {
  const { result } = wrapper;
  const commands = result ? literalShellCommands(wrapper.source) : undefined;
  if (
    !(result && commands) ||
    commands.some((command) => readsPullComments(command)) ||
    events.some(
      ({ kind, verified, call }) =>
        kind === Kind.PullMutate && verified && call === wrapper.line
    )
  ) {
    return;
  }
  const write = agreed(
    commands.flatMap((command) => {
      const posted = postedWriteIntent(command);
      return posted ? [posted] : [];
    })
  );
  const pull = write && postedWriteReceipt(write, result.outputs.join("\n"));
  if (pull) {
    events.push({
      kind: Kind.PullMutate,
      line: result.line,
      call: wrapper.line,
      callTurn: wrapper.turn,
      callId: `${wrapper.line}:posted`,
      cwd: wrapper.cwd,
      targets: [`${pull.repo}#${pull.id}`],
      verified: true,
    });
  }
}

function proofByOperation(
  emissions: readonly (number | undefined)[],
  outputs: readonly string[]
): Map<number, string> {
  const result = new Map<number, string>();
  if (emissions.length === outputs.length) {
    for (const [i, index] of emissions.entries()) {
      const output = outputs[i];
      if (index !== undefined && output !== undefined) {
        const row = object(decode(output));
        if (row.i === undefined || integer(row.i) === index) {
          result.set(index, output);
        }
      }
    }
  }
  return result;
}

function observeOperation(
  tracker: SegmentOperations,
  operation: Operation,
  events: SegmentEvent[]
): void {
  const { line, item, name, args, output, index } = operation;
  const id = `${item.line}:${index}`;
  if (output === undefined) {
    tracker.call(id, { line, turn: item.turn, cwd: item.cwd, name, args });
    return;
  }
  const { text, failed } = unwrap(output);
  if (name === "create_goal") {
    const objective = str(args.objective);
    if (objective && !failed) {
      tracker.goal(line, item.line, item.turn, objective, item.cwd);
    }
    return;
  }
  tracker.result(id, line, text, undefined, failed);
  if (name === "exec_command" && !failed) {
    wrappedPullReceipts(operation, text, events);
    const command = str(args.cmd ?? args.command) ?? "";
    const document = documentApiCall(command, item.cwd);
    if (document?.action === DocumentApiAction.Comment) {
      const receipt = documentCommentReceipt(text, document.identifier);
      if (receipt) {
        events.push({
          kind: Kind.DocumentComment,
          line,
          call: item.line,
          callTurn: item.turn,
          callId: id,
          detail: receipt,
          targets: [document.identifier],
          verified: true,
        });
      }
    }
    const cwd = literalCommitDirectory(command, str(args.workdir) ?? item.cwd);
    const commit = cwd ? printedCommit(text) : undefined;
    const branch = namedBranchValue(commit?.branch);
    if (commit && branch && cwd) {
      events.push({
        kind: Kind.BranchCommit,
        line,
        call: item.line,
        callTurn: item.turn,
        callId: id,
        cwd,
        targets: [branch],
        verified: true,
        commit: { sha: commit.sha, receipt: line },
      });
    }
  }
}

function wrappedPullReceipts(
  { args, item, index, line }: Operation,
  text: string,
  events: SegmentEvent[]
): void {
  const command = str(args.cmd ?? args.command);
  if (!(command && githubCommand.test(command))) {
    return;
  }
  const cwd = str(args.workdir) ?? item.cwd;
  const id = `${item.line}:${index}`;
  const source = {
    line,
    call: item.line,
    callId: id,
    callTurn: item.turn,
    cwd,
    verified: true as const,
  };
  const identity = new PullIdentity().inspect(command, cwd);
  const heads =
    identity &&
    observedPullHeads(identity, {
      kind: RecordKind.Result,
      id,
      line,
      data: {},
      text,
    });
  for (const { pull, branch, repo } of heads ?? []) {
    const targets = [`${pull.repo}#${pull.id}`];
    events.push({
      ...source,
      kind: Kind.PullHead,
      targets,
      pullHead: { branch, repo },
    });
    if (identity?.create) {
      events.push({ ...source, kind: Kind.PullCreate, targets });
    }
  }
  const active = shellSegments(command, cwd).filter(
    ({ words }) => words[0] !== "cd"
  );
  const patch = active.find(
    ({ words, before }) =>
      !before?.endsWith("$(") && words[0] === "gh" && words[1] === "api"
  );
  const edit = patch && issueCommentEdit(patch.words.slice(2));
  const pull = edit && issueCommentEditReceipt(shellBody(text).trim(), edit);
  if (pull && active.filter(({ words }) => words[0] === "gh").length === 1) {
    events.push({
      ...source,
      kind: Kind.PullMutate,
      targets: [`${pull.repo}#${pull.id}`],
    });
  }
}

function unwrap(text: string): { text: string; failed: boolean } {
  const decoded = decode(text);
  const envelope = object(decoded);
  if (envelope.status === "rejected") {
    return { text: "", failed: true };
  }
  const value = envelope.status === "fulfilled" ? envelope.value : decoded;
  const fields = object(value);
  const output = str(fields.output ?? fields.stdout);
  if (output !== undefined || fields.output === "") {
    return {
      text: output ?? "",
      failed:
        [fields.exit_code, fields.exitCode].some(
          (code) => code != null && code !== 0
        ) ||
        fields.success === false ||
        fields.interrupted === true ||
        Boolean(fields.session_id),
    };
  }
  return { text: str(value) ?? text, failed: false };
}

function emittedPlan(
  create: number,
  sources: ReturnType<typeof analyzeWrapper>["emittedSources"],
  outputs: readonly string[]
): string | undefined {
  const targets = new Set<string>();
  if (sources.length !== outputs.length) {
    return;
  }
  for (const [i, entries] of sources.entries()) {
    const emitted = decode(outputs[i] ?? "");
    for (const source of entries) {
      if (
        source.index === create &&
        source.responsePath.every((field) => field === "value")
      ) {
        const received = emittedValue(emitted, source.path);
        const target = versionedPlanReceipt(received);
        if (target) {
          targets.add(target);
        }
      }
    }
  }
  return unique(targets);
}

function emittedValue(
  value: unknown,
  path: readonly (string | number)[]
): unknown {
  let at = value;
  for (const key of path) {
    at = typeof key === "number" ? items(at)[key] : object(at)[key];
  }
  return at;
}

const githubCommand = /\bgh (?:pr|api)\b/;
const relevant =
  /mcp__closedloop__\w*document|tools\.write_stdin|tools\.create_goal|tools\.update_plan|tools\.exec_command[\s\S]{0,1400}(?:\b(?:curl|gh|git|jq)\s|(?:plan|planning)[_-]template\.md)/;
const provenRelevant =
  /tools\.exec_command[\s\S]{0,4000}?\bgit\b[^\r\n]{0,400}?\bpush\b/;
const metadata =
  /^(?:Script completed|Output:|Wall time:|Duration:|Runtime:|Process )/i;
const acceptedTool =
  /^(?:exec_command|write_stdin|create_goal|mcp__closedloop__(?:(?:get|update|delete)_document|create_document_version))$/;
const acceptedEvents = new Set<Kind>([
  Kind.DocumentComment,
  Kind.BranchCommit,
  Kind.BranchPublication,
  Kind.DocumentWrite,
  Kind.Goal,
  Kind.PullCreate,
  Kind.PullHead,
  Kind.PullMutate,
  Kind.DocumentCreate,
  Kind.DraftStart,
  Kind.PaidRead,
  Kind.PaidStatusRead,
]);
const createDocument = "mcp__closedloop__create_document";
