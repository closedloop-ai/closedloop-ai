import { BranchReviews, type ReviewAction } from "./branch-review.ts";
import {
  CommissionedGit,
  type commissionedBranch,
} from "./commissioned-git.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import { queuedMergeDetail, queuedMergeReceipt } from "./merge-receipts.ts";
import {
  literalTicketBatch,
  returnedTicketBatch,
  savedFilePath,
  statusRead,
} from "./paid-action-evidence.ts";
import {
  uploadedPlanPath,
  uploadedPlanReceipt,
} from "./plan-upload-receipt.ts";
import { inlineCommentDetail, inlineCommentReceipt } from "./pull-comment.ts";
import {
  SegmentKind as Kind,
  type SegmentEvent,
  unique,
} from "./segment-events.ts";
import {
  documentBasename,
  documentFile,
  exactPullUrl,
  isTypedSlug,
  namedBranchValue,
  pullKey,
  references,
  segmentPrompt,
} from "./segment-prompts.ts";
import {
  capturedPath,
  RemoteRead,
  repositoryName,
  shellAction,
} from "./segment-shell.ts";
import { type ShellSegment, shellSegments } from "./shell-segments.ts";
import { decode, integer, items, object, str } from "./transcript-fields.ts";

export type Fields = Record<string, unknown>;
type Operation = Kind | typeof RemoteRead;
type Action = {
  line: number;
  turn: number;
  kind: Operation;
  target?: string;
  cwd?: string;
  lookup?: string;
  detail?: string;
  refs?: string[];
  filePath?: string;
  uploadPath?: string;
  fileContents?: string;
  callId?: string;
  statusChange?: string;
  review?: ReviewAction;
};
type Call = {
  name: string;
  args: Fields;
  line: number;
  cwd?: string;
  turn: number;
};

export class SegmentOperations {
  private readonly pending = new Map<string, Action>();
  private readonly seen = new Set<string>();
  private readonly repos = new Map<string, string>();
  private readonly issues = new Map<string, string>();
  private readonly branchReviews = new BranchReviews();
  private readonly commits: CommissionedGit;

  private readonly emit: (event: SegmentEvent) => void;

  constructor(emit: (event: SegmentEvent) => void) {
    this.emit = emit;
    this.commits = new CommissionedGit(emit);
  }

  cut(): void {
    this.pending.clear();
    this.commission(0);
    this.repos.clear();
    this.issues.clear();
    this.branchReviews.clear();
  }

  commission(
    line: number,
    binding?: ReturnType<typeof commissionedBranch>
  ): void {
    this.commits.assign(line, binding);
  }

  handback(text: string, line: number): void {
    this.commits.handback(text, line);
  }

  repository(cwd?: string, source?: string): void {
    const repo = repositoryName(source);
    if (cwd && repo) {
      this.repos.set(cwd, repo);
    }
  }

  repositoryAt(cwd?: string): string | undefined {
    return cwd ? this.repos.get(cwd) : undefined;
  }

  call(id: string | undefined, call: Call): void {
    if (!id || this.seen.has(id)) {
      return;
    }
    if (this.pending.delete(id)) {
      this.seen.add(id);
      return;
    }
    const actions = this.classify(call, id);
    const [sole] = actions;
    if (actions.length === 1 && sole) {
      this.pending.set(id, { ...sole, callId: id });
      this.reviewIntent(sole, id);
    }
    for (const action of actions) {
      const kind = intents.get(action.kind);
      if (
        kind === undefined ||
        !(action.target || targetlessIntents.has(kind))
      ) {
        continue;
      }
      const { line, cwd, detail, turn, target } = action;
      if (action.kind === Kind.FileWrite && !documentFile(target)) {
        continue;
      }
      this.emit({
        line,
        kind,
        targets: target ? [target] : [],
        cwd,
        detail,
        callTurn:
          kind === Kind.DraftStart || kind === Kind.DocumentWriteIntent
            ? turn
            : undefined,
      });
    }
  }

  result(
    id: string | undefined,
    line: number,
    value: string,
    auxiliary?: unknown,
    failed = false
  ): void {
    const action = id ? this.pending.get(id) : undefined;
    if (!(id && (action || this.commits.awaits(id)))) {
      return;
    }
    const rejected = failed || failedExecution(value, auxiliary);
    const body = outputBody(value);
    this.commits.result(id, line, body, auxiliary, rejected);
    this.pending.delete(id);
    this.seen.add(id);
    if (!action || rejected) {
      return;
    }
    const objects = [...resultObjects(body, auxiliary)];
    if (objects.some(({ isError }) => isError === true)) {
      return;
    }
    if (action.review) {
      const review = this.branchReviews.settle(action.review, body);
      if (review) {
        this.emit({
          kind: Kind.BranchReview,
          line,
          targets: [review.branch],
          call: action.line,
          callId: action.callId,
          reviewOrigin: review.origin,
          ...(action.review.kind === "read" && {
            reviewPath: action.review.path,
          }),
        });
      }
      return;
    }
    if (action.kind === Kind.SourceInspection) {
      if (body) {
        this.emit({
          kind: Kind.SourceInspection,
          line,
          call: action.line,
          callTurn: action.turn,
          cwd: action.cwd,
          targets: [],
        });
      }
      return;
    }
    this.settle(action, line, body, objects, auxiliary);
  }

  goal(
    line: number,
    call: number,
    turn: number,
    objective: string,
    cwd?: string
  ): void {
    const refs = references(objective.slice(0, 4500));
    const documents = references(objective, true);
    const plan = unique(
      refs.filter(
        (slug) =>
          slug.startsWith("PLN-") &&
          documents.some((file) => file.toUpperCase().startsWith(`${slug}-`))
      )
    );
    const target = plan ?? unique(refs);
    if (target) {
      this.emit({
        kind: Kind.Goal,
        line,
        call,
        callTurn: turn,
        targets: [target],
        cwd,
      });
    }
  }

  private classify(call: Call, id: string): Action[] {
    const operation =
      call.name.split("__").at(-1)?.toLowerCase().replaceAll("_", "-") ?? "";
    const { args } = call;
    const action = (kind: Operation, data: Partial<Action> = {}): Action => ({
      line: call.line,
      turn: call.turn,
      cwd: call.cwd,
      kind,
      ...data,
    });
    if (shellTools.has(call.name) || shellOperations.has(operation)) {
      return this.shell(call, id);
    }
    const providerAction = this.providerAction(call, operation);
    if (providerAction) {
      return [action(providerAction.kind, providerAction)];
    }
    const file = nativeFileAction(call);
    if (file) {
      return [action(file.kind, file)];
    }
    if (launchTools.has(call.name) || operation === "spawn-agent") {
      const prompt = segmentPrompt(
        str(args.prompt ?? args.message) ?? "",
        call.line
      );
      const refs =
        prompt && launchDirectives.has(prompt.kind) ? prompt.targets : [];
      return [action(Kind.Launch, { refs })];
    }
    return [];
  }

  private providerAction(
    call: Call,
    operation: string
  ): Omit<Action, "line" | "turn"> | undefined {
    const { args } = call;
    const objective = str(args.objective);
    if (operation === "create-goal" && objective) {
      return { kind: Kind.Goal, refs: [objective] };
    }
    if (call.name.includes("github")) {
      return githubAction(operation, args);
    }
    if (call.name.includes("closedloop") && documentOperation.test(operation)) {
      return { kind: documentKind(operation), ...this.documentScope(args) };
    }
  }

  private documentScope(
    args: Fields
  ): Pick<Action, "target" | "lookup" | "detail" | "statusChange"> {
    const lookup = documentLookup(args);
    const target =
      unique(lookup.slugs) ??
      (lookup.id ? this.issues.get(lookup.id) : undefined);
    const detail =
      "status" in args && !contentFields.some((key) => key in args)
        ? "status"
        : "content";
    const status = str(args.status);
    const expected = str(args.expectedStatus ?? args.expected_status);
    const statusChange = expected && status !== expected ? status : undefined;
    return { target, lookup: lookup.id, detail, statusChange };
  }

  private shell(call: Call, id: string): Action[] {
    const command = str(call.args.cmd ?? call.args.command);
    if (
      !command ||
      call.args.run_in_background === true ||
      command.length > shellLimit ||
      command.includes("\0")
    ) {
      return [];
    }
    const cwd =
      capturedPath(str(call.args.workdir ?? call.args.cwd), call.cwd) ??
      call.cwd;
    const segments = shellSegments(command, cwd);
    const uploadPath = uploadedPlanPath(segments);
    if (uploadPath) {
      return [
        {
          line: call.line,
          turn: call.turn,
          cwd,
          kind: Kind.DocumentCreate,
          uploadPath,
        },
      ];
    }
    this.commits.call(id, call.line, segments);
    if (inspectsSource(segments)) {
      return [
        { line: call.line, turn: call.turn, cwd, kind: Kind.SourceInspection },
      ];
    }
    const review = this.branchReviews.classify(segments, call.line);
    if (review) {
      return [
        {
          line: call.line,
          turn: call.turn,
          cwd,
          kind: Kind.BranchReview,
          review,
        },
      ];
    }
    const status = statusRead(segments);
    if (status) {
      return [
        {
          line: call.line,
          turn: call.turn,
          cwd,
          kind: Kind.PaidStatusRead,
          target: status,
        },
      ];
    }
    const batch = literalTicketBatch(command);
    if (batch.length) {
      return [
        {
          line: call.line,
          turn: call.turn,
          cwd,
          kind: Kind.PaidRead,
          refs: batch,
        },
      ];
    }
    return segments.flatMap(({ words, cwd: dir, before }) => {
      if (before?.endsWith("$(")) {
        return [];
      }
      const parsed = shellAction(words, dir, this.repos);
      return parsed ? [{ line: call.line, turn: call.turn, ...parsed }] : [];
    });
  }

  private settle(
    action: Action,
    line: number,
    body: string,
    objects: readonly Fields[],
    auxiliary?: unknown
  ): void {
    const { kind, cwd, turn } = action;
    if (kind === RemoteRead) {
      const repo = unique(
        Array.from(body.slice(0, 5000).matchAll(remoteText), (match) =>
          repositoryName(match[0])
        )
      );
      if (cwd && repo) {
        this.repos.set(cwd, repo);
      }
      return;
    }
    if (kind === Kind.Goal) {
      this.goal(line, action.line, turn, action.refs?.[0] ?? "", cwd);
      return;
    }
    if (kind === Kind.Launch) {
      const child = launchId(body, objects);
      if (child && action.refs?.length) {
        this.emit({
          kind,
          line,
          targets: action.refs,
          cwd,
          detail: child,
          call: action.line,
          callTurn: turn,
        });
      }
      return;
    }
    if (kind === Kind.PaidRead) {
      this.settleTicketBatch(action, line, body);
      return;
    }
    const target = this.settledTarget(action, body, objects);
    if (!target) {
      return;
    }
    const receipt: SegmentEvent = {
      kind,
      line,
      targets: [target],
      cwd,
      detail: action.detail,
      proofPath: action.uploadPath,
      verified:
        action.uploadPath ||
        action.detail === inlineCommentDetail ||
        action.detail === queuedMergeDetail ||
        verifiedDocument(action, target, objects)
          ? true
          : undefined,
      callId: action.callId,
      call: action.line,
      callTurn: turn,
    };
    if (kind === Kind.FileWrite) {
      const proofPath = savedFilePath(
        action.filePath,
        action.fileContents,
        auxiliary,
        cwd
      );
      if (proofPath) {
        this.emit({ ...receipt, kind: Kind.SavedFile, proofPath });
      }
      if (!documentFile(target)) {
        return;
      }
    }
    this.emit(receipt);
  }

  private settleTicketBatch(action: Action, line: number, body: string): void {
    const targets = action.refs;
    if (targets && returnedTicketBatch(body, targets)) {
      this.emit({
        kind: Kind.PaidRead,
        line,
        call: action.line,
        callTurn: action.turn,
        callId: action.callId,
        targets,
      });
    }
  }

  private settledTarget(
    action: Action,
    body: string,
    objects: readonly Fields[]
  ): string | undefined {
    const { kind, target } = action;
    if (action.uploadPath) {
      return uploadedPlanReceipt(body);
    }
    if (action.detail === inlineCommentDetail) {
      return target && inlineCommentReceipt(body, target) ? target : undefined;
    }
    if (action.detail === queuedMergeDetail) {
      return queuedMergeReceipt(body, target);
    }
    if (pullOperations.has(kind)) {
      return this.settlePull(
        action,
        pullReceipt(body, objects, kind === Kind.PullCreate)
      );
    }
    if (documentOperations.has(kind)) {
      return this.settleDocument(action, documentReceipt(objects));
    }
    if (kind === Kind.BranchRead) {
      return namedBranchValue(body);
    }
    if (kind === Kind.BranchSwitch) {
      const switched = unique(
        Array.from(
          body.slice(0, 5000).matchAll(switchedBranch),
          (match) => match[1]
        )
      );
      return target === switched ? target : undefined;
    }
    return target;
  }

  private settlePull(action: Action, received?: string): string | undefined {
    const { kind, cwd, target, lookup } = action;
    if (kind !== Kind.PullCreate) {
      return compatibleReadback(target, lookup, received);
    }
    const repo = received?.split("#")[0];
    if (received && repo && (!lookup || lookup === repo)) {
      if (!lookup && cwd && !this.repos.has(cwd)) {
        this.repos.set(cwd, repo);
      }
      return received;
    }
  }

  private settleDocument(
    action: Action,
    received?: string
  ): string | undefined {
    const { target, lookup } = action;
    if (received && target && received !== target) {
      return;
    }
    if (lookup && received) {
      this.issues.set(lookup, received);
    }
    return received ?? target;
  }

  private reviewIntent({ review, line, cwd }: Action, callId: string): void {
    if (!(receiptFeatures.reviewPacketHold && review?.kind === "read")) {
      return;
    }
    this.emit({
      kind: Kind.BranchReviewIntent,
      line,
      targets: [review.source.branch],
      cwd,
      call: line,
      callId,
      reviewOrigin: review.source.origin,
      reviewPath: review.path,
    });
  }
}

export function* resultObjects(...values: unknown[]): Generator<Fields> {
  const pending = values.map((value) => ({ value, depth: 0 }));
  while (pending.length) {
    const entry = pending.pop();
    if (!entry || entry.depth > 4) {
      continue;
    }
    const raw = str(entry.value);
    const value =
      raw && jsonPrefix.test(raw) && raw.length <= jsonLimit
        ? decode(raw)
        : entry.value;
    const depth = entry.depth + 1;
    if (Array.isArray(value) && value.length <= 10) {
      pending.push(...items(value).map((item) => ({ value: item, depth })));
    } else {
      const fields = object(value);
      yield fields;
      for (const key of envelopeKeys) {
        if (key in fields) {
          pending.push({ value: fields[key], depth });
        }
      }
    }
  }
}

export function documentReceipt(objects: Iterable<Fields>): string | undefined {
  const slugs = new Set<string>();
  for (const fields of objects) {
    if (fields.error || fields.errors || fields.isError) {
      continue;
    }
    for (const key of slugKeys) {
      const value = str(fields[key]);
      if (value && isTypedSlug(value)) {
        slugs.add(value.toUpperCase());
      }
    }
  }
  return unique(slugs);
}

function documentLookup(args: Fields): { slugs: string[]; id?: string } {
  const ids = lookupKeys
    .map((key) => str(args[key]))
    .filter((value) => value !== undefined);
  return {
    slugs: ids.filter(isTypedSlug).map((value) => value.toUpperCase()),
    id: ids.find((id) => uuid.test(id)),
  };
}

function documentKind(operation: string): Kind {
  if (operation.startsWith("get-")) {
    return Kind.DocumentRead;
  }
  return operation.startsWith("create-")
    ? Kind.DocumentCreate
    : Kind.DocumentWrite;
}

function githubAction(
  operation: string,
  args: Fields
): Pick<Action, "kind" | "target" | "lookup"> | undefined {
  const number = integer(
    args.pullNumber ?? args.pull_number ?? args.pull_request_number
  );
  const owner = str(args.owner);
  const name = str(args.repo ?? args.repository);
  const repo = owner && name ? repositoryName(`${owner}/${name}`) : undefined;
  if (operation.includes("pull") && number && repo) {
    return {
      kind: readPrefix.test(operation) ? Kind.PullRead : Kind.PullMutate,
      target: `${repo}#${number}`,
      lookup: String(number),
    };
  }
}

function compatibleReadback(
  target: string | undefined,
  number: string | undefined,
  received?: string
): string | undefined {
  if (!received) {
    return target;
  }
  if (
    (!target || target === received) &&
    (!number || received.endsWith(`#${number}`))
  ) {
    return received;
  }
}

function pullReceipt(
  body: string,
  objects: readonly Fields[],
  creation: boolean
): string | undefined {
  const targets = new Set<string>();
  for (const fields of objects) {
    if (fields.error || fields.errors || fields.isError) {
      continue;
    }
    for (const url of [str(fields.url), str(fields.html_url)]) {
      const match = exactPullUrl.exec(url ?? "");
      if (
        match &&
        (fields.number == null || String(fields.number) === match[2])
      ) {
        targets.add(pullKey(match));
      }
    }
  }
  const lines = creation ? body.slice(0, 5000).split("\n") : [body];
  for (const line of lines) {
    const match = exactPullUrl.exec(line.trim());
    if (match) {
      targets.add(pullKey(match));
    }
  }
  return unique(targets);
}

function launchId(
  body: string,
  objects: readonly Fields[]
): string | undefined {
  const ids = new Set<string>();
  for (const fields of objects) {
    for (const key of agentIdKeys) {
      const id = str(fields[key]);
      if (id && (uuid.test(id) || shortAgent.test(id))) {
        ids.add(id);
      }
    }
  }
  for (const match of body.slice(0, 8000).matchAll(agentLine)) {
    if (match[1]) {
      ids.add(match[1]);
    }
  }
  return unique(ids);
}

function nativeFileAction(
  call: Call
): Pick<Action, "kind" | "target" | "filePath" | "fileContents"> | undefined {
  if (!fileTools.has(call.name)) {
    return;
  }
  const file = str(call.args.file_path);
  const writes = call.name === "Write";
  const target = writes ? documentBasename(file) : documentFile(file);
  if (target) {
    return {
      target,
      kind: call.name === "Read" ? Kind.FileRead : Kind.FileWrite,
      filePath: writes ? capturedPath(file, call.cwd) : undefined,
      fileContents: writes ? str(call.args.content) : undefined,
    };
  }
}

function verifiedDocument(
  action: Action,
  target: string,
  objects: readonly Fields[]
): boolean {
  if (
    !documentOperations.has(action.kind) ||
    documentReceipt(objects) !== target
  ) {
    return false;
  }
  if (action.detail === "status" && action.kind === Kind.DocumentWrite) {
    return Boolean(
      action.statusChange &&
        objects.some(
          (item) =>
            item.status === action.statusChange && item.changed !== false
        )
    );
  }
  return true;
}

function inspectsSource(segments: readonly ShellSegment[]): boolean {
  return (
    segments.some(({ words }) => words[0] === "git" && words[1] === "grep") &&
    segments.every(
      ({ words, before }) =>
        words.every((word) => !redirect.test(word)) &&
        (words[0] === "cd" ||
          (words[0] === "git" && words[1] === "grep") ||
          (before === "|" && inspectionFilters.has(words[0] ?? "")))
    )
  );
}

function outputBody(text: string): string {
  const prefix = outputMark.exec(text.slice(0, 2000));
  return (prefix ? text.slice(prefix.index + prefix[0].length) : text).trim();
}

function failedExecution(value: string, auxiliary: unknown): boolean {
  const extra = object(auxiliary);
  return (
    executionError.test(value.slice(0, 1800)) ||
    extra.success === false ||
    Boolean(extra.interrupted) ||
    [extra.exitCode, extra.exit_code].some((code) => code != null && code !== 0)
  );
}

const inspectionFilters = new Set(["head", "cut"]);
const redirect = /^[<>]|\$\(|`/;

const intents = new Map<Operation, Kind>([
  [Kind.PullRead, Kind.PullReadIntent],
  [Kind.PullMutate, Kind.PullMutateIntent],
  [Kind.BranchSwitch, Kind.CheckoutIntent],
  [Kind.DraftStart, Kind.DraftStart],
  [Kind.DocumentWrite, Kind.DocumentWriteIntent],
  [Kind.DocumentRead, Kind.DocumentReadIntent],
  [Kind.FileWrite, Kind.FileWriteIntent],
]);
const targetlessIntents = new Set<Kind>([Kind.CheckoutIntent, Kind.DraftStart]);
const pullOperations = new Set<Operation>([
  Kind.PullCreate,
  Kind.PullCheckout,
  Kind.PullRead,
  Kind.PullMutate,
]);
const documentOperations = new Set<Operation>([
  Kind.DocumentCreate,
  Kind.DocumentRead,
  Kind.DocumentWrite,
]);
const launchDirectives = new Set<Kind>([
  Kind.Directive,
  Kind.Delivery,
  Kind.Mention,
]);
const shellTools = new Set([
  "Bash",
  "exec_command",
  "shell_command",
  "terminal_exec",
]);
const shellOperations = new Set(["exec-command", "shell-command"]);
const fileTools = new Set(["Read", "Write", "Edit", "MultiEdit"]);
const launchTools = new Set(["Agent", "Task", "spawn_agent"]);
const envelopeKeys = [
  "data",
  "structuredContent",
  "result",
  "document",
  "feature",
  "pull_request",
  "content",
  "text",
];
const slugKeys = [
  "slug",
  "identifier",
  "documentSlug",
  "issueSlug",
  "shortId",
  "id",
];
const lookupKeys = [
  "id",
  "slug",
  "documentId",
  "document_id",
  "featureId",
  "issueId",
];
const contentFields = ["body", "content", "title", "description"];
const agentIdKeys = ["agentId", "agent_id", "thread_id", "threadId"];
const shellLimit = 35_000;
const jsonLimit = 1_000_000;
const jsonPrefix = /^[{[]/;
const remoteText =
  /(?:https?:\/\/github\.com\/|ssh:\/\/git@github\.com\/|git@github\.com:)[\w.-]+\/[\w.-]+/gi;
const documentOperation =
  /^(?:get-document|update-document|create-document|get-feature|update-feature|get-issue|update-issue)/;
const readPrefix = /^(?:get-|list-|pull-request-read)/;
const switchedBranch = /Switched to (?:a new )?branch ['"]([^'"]+)['"]/gi;
const uuid = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const shortAgent = /^[a-z]?[a-f0-9]{7,40}$/;
const agentLine = /^\s*agentId:\s*([a-z]?[a-f0-9]{7,40})\b/gim;
const outputMark = /^(?:final output|output):[ \t]*\r?\n/im;
const executionError =
  /^(?:process exited with code [1-9]\d*|error:|fatal:|gh:|\s*permission denied|process running with session id|pull request .* already exists)/im;
