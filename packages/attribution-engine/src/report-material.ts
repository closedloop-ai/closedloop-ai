import { createHash } from "node:crypto";
import { hostedPublicationReceipt } from "./branch-publication.ts";
import { writeBody } from "./effects.ts";
import { type Artifact, ArtifactKind } from "./evidence-terms.ts";
import { shellBody, shellFailed } from "./git-command.ts";
import { type Node, Operation } from "./graph-model.ts";
import type { CallRecord, ResultRecord } from "./model.ts";
import { inlineCommentTarget } from "./pull-comment.ts";
import {
  type CommentCall,
  CommentReadbacks,
  commentCall,
} from "./report-comment.ts";
import { resultJson } from "./result-json.ts";
import { type ShellSegment, shellSegments } from "./shell-segments.ts";
import { object, str } from "./transcript-fields.ts";
import { gitOperation } from "./worktree.ts";

export type MaterialUse = {
  source: number;
  received: number;
  sink: number;
  worker?: string;
  paidRead?: number;
};

type Source = Omit<MaterialUse, "sink"> & { recordId?: string };
type Visible = (source: Source, sink: Node) => boolean;

export type MaterialReceipt = {
  node: number;
  line: number;
  artifact: Artifact;
  directory?: string;
  witness?: number;
};

type Push = { branch: string; directory: string };

export class ReportMaterial {
  readonly uses: MaterialUse[] = [];
  readonly receipts: MaterialReceipt[] = [];
  private readonly comments = new CommentReadbacks();
  readonly readbacks = new Set<number>();
  readonly mergeChecks = new Set<number>();
  readonly statusCalls = new Set<number>();
  private readonly sources = new Map<string, Source[]>();

  clear(): void {
    this.sources.clear();
    this.comments.clear();
  }

  report(source: Source, text: string): void {
    const keys = shingles(text);
    if (keys.size && source.worker === undefined) {
      this.readbacks.add(source.source);
    }
    for (const key of keys) {
      const owners = this.sources.get(key) ?? [];
      if (!owners.some((owner) => sameSource(owner, source))) {
        owners.push(source);
        this.sources.set(key, owners);
      }
    }
  }

  recordFailedComment(
    node: Node,
    post: NonNullable<MaterialCall["commentPost"]>,
    result: ResultRecord
  ): void {
    this.comments.post(node, post, result);
  }

  observeReceipt(
    node: Node,
    call: MaterialCall,
    result: ResultRecord,
    visible: Visible
  ): void {
    if (call.push && hostedPublicationReceipt(call.push.branch, result)) {
      this.receipts.push({
        node: node.index,
        line: result.line,
        directory: call.push.directory,
        artifact: { kind: ArtifactKind.Branch, id: call.push.branch },
      });
    }
    if (call.pullView) {
      this.comments.view(node, result);
    }
    if (call.commentPost) {
      this.comments.post(node, call.commentPost, result);
    }
    if (call.inlinePost) {
      const branch = this.comments.inlinePost(call.inlinePost, result);
      if (branch) {
        this.receipts.push({
          node: node.index,
          line: result.line,
          artifact: { kind: ArtifactKind.Branch, id: branch },
        });
      }
    }
    if (call.commentRead) {
      this.consumeComments(node, call.commentRead, result, visible);
    }
  }

  private consumeComments(
    node: Node,
    target: string,
    result: ResultRecord,
    visible: Visible
  ): void {
    const batch = this.comments.read(
      target,
      result.line,
      result,
      sharedMaterial
    );
    if (!batch) {
      return;
    }
    this.receipts.push({
      node: batch.post.index,
      witness: node.index,
      line: result.line,
      artifact: { kind: ArtifactKind.Branch, id: batch.branch },
    });
    this.uses.push({
      source: node.index,
      received: result.line,
      sink: batch.post.index,
    });
    const before = this.uses.length;
    for (const body of batch.bodies) {
      this.consume(batch.post, body, (source) => visible(source, batch.post));
    }
    if (batch.retryOf && this.uses.length > before) {
      this.uses.push({
        source: batch.retryOf.index,
        received: result.line,
        sink: batch.post.index,
      });
    }
  }

  consume(
    node: Node,
    text: string,
    visible: (source: Source) => boolean
  ): void {
    const matches: Source[] = [];
    for (const hash of shingles(text)) {
      const owners = this.sources.get(hash)?.filter(visible);
      const [owner] = owners ?? [];
      if (
        owners?.length === 1 &&
        owner &&
        !matches.some((previous) => sameSource(previous, owner))
      ) {
        matches.push(owner);
      }
    }
    for (const { source, received, worker, paidRead } of matches) {
      this.uses.push({ source, received, sink: node.index, worker, paidRead });
    }
  }
}

export type MaterialCall = CommentCall & {
  push?: Push;
  added?: string;
  readback?: true;
  mergeCheck?: true;
  statusWrite?: true;
};

export function materialCall(node: Node, call: CallRecord): MaterialCall {
  const tool = call.name.toLowerCase();
  const args = call.args;
  if (
    tool === "mcp__closedloop__get-document" ||
    tool === "mcp__closedloop__get-document-content"
  ) {
    return { readback: true };
  }
  if (shellTool.test(tool) && (args.command || args.cmd)) {
    return shellMaterialCall(tool, args, call.cwd);
  }
  if (node.operation === Operation.Mutate) {
    const expected = str(args.expectedStatus ?? args.expected_status);
    const status = str(args.status);
    return {
      added: writeBody(args),
      statusWrite:
        tool === "mcp__closedloop__update-document" &&
        expected &&
        status &&
        status !== expected
          ? true
          : undefined,
    };
  }
  if (node.operation === Operation.Edit) {
    return { added: editAdditions(args) };
  }
  return shellMaterialCall(tool, args, call.cwd);
}

function shellMaterialCall(
  tool: string,
  args: CallRecord["args"],
  cwd?: string
): MaterialCall {
  const command = str(args.command ?? args.cmd);
  if (
    !(
      command &&
      command.length <= 65_536 &&
      shellTool.test(tool) &&
      traceShell.test(command)
    )
  ) {
    return {};
  }
  if (
    mergeQuery.test(command) &&
    mergeFields.every((field) => field.test(command))
  ) {
    return { mergeCheck: true };
  }
  const directory = str(args.workdir ?? args.cwd) ?? cwd;
  const segments = shellSegments(command, directory);
  const auxiliary = {
    ...commentCall(segments, command),
    push: materialPush(segments, directory),
  };
  const [direct] = segments.filter(({ words }) => words[0] !== "cd");
  if (
    direct &&
    segments.every(({ words }) => words[0] === "cd" || words === direct.words)
  ) {
    const { words } = direct;
    const post =
      words[0] === "gh" && words[1] === "api"
        ? inlineCommentTarget(words.slice(2))
        : undefined;
    const body = words.find((word) => word.startsWith("body="));
    if (post && body) {
      return {
        ...auxiliary,
        inlinePost: post,
        added: body.slice("body=".length),
      };
    }
  }
  return auxiliary;
}

export function documentMaterial(result: ResultRecord): string | undefined {
  const view = resultJson(result.text);
  if (view.repeatedKeys) {
    return;
  }
  const root = view.row;
  const data = object(root.data);
  const payload = object(root.structuredContent);
  for (const row of [
    root,
    data,
    payload,
    object(data.document),
    object(root.document),
  ]) {
    const body = str(row.content ?? row.versionContent ?? row.markdown);
    if (body) {
      return body;
    }
  }
}

export function isMergedResult(result: ResultRecord): boolean {
  if (result.failed || shellFailed(result)) {
    return false;
  }
  const text = shellBody(result.text).trim();
  const { row, repeatedKeys } = resultJson(text);
  if (repeatedKeys) {
    return false;
  }
  if (Object.keys(row).length) {
    const mergedAt = str(row.mergedAt);
    const oid = str(object(row.mergeCommit).oid);
    return (
      (row.state === undefined || row.state === "MERGED") &&
      Boolean(
        mergedAt && isoTimestamp.test(mergedAt) && oid && commitId.test(oid)
      )
    );
  }
  return text.split("\n").some((line) => timedCommit.test(line));
}

export function workerReports(
  node: Node,
  result: ResultRecord
): [string, string][] {
  const [worker] = node.resultThreadRefs ?? [];
  if (
    node.tool?.toLowerCase() === "agent" &&
    result.data.status === "completed" &&
    worker &&
    node.resultThreadRefs?.length === 1 &&
    result.text
  ) {
    return [[worker, result.text]];
  }
  if (node.tool !== "wait_agent") {
    return [];
  }
  const { row, repeatedKeys } = resultJson(shellBody(result.text));
  if (repeatedKeys) {
    return [];
  }
  return (node.threadRefs ?? []).flatMap((worker) => {
    const text = str(object(object(row.status)[worker]).completed);
    return text ? [[worker, text]] : [];
  });
}

function materialPush(
  segments: readonly ShellSegment[],
  initial?: string
): Push | undefined {
  let directory = initial;
  const bindings = new Map<string, string>();
  const pushes: Push[] = [];
  for (const segment of segments) {
    const [first, argument] = segment.words;
    const pair =
      segment.words.length === 1 ? literalDirectory.exec(first ?? "") : null;
    if (pair?.[1] && pair[2]) {
      bindings.set(pair[1], pair[2]);
    }
    if (first === "cd") {
      directory =
        segment.cwd ??
        bindings.get(argument?.replace(variablePrefix, "") ?? "");
    }
    const push = segmentPush(segment, directory);
    if (push) {
      pushes.push(push);
    }
  }
  return pushes.length === 1 ? pushes[0] : undefined;
}

function segmentPush(
  { words, before }: ShellSegment,
  directory?: string
): Push | undefined {
  const git = words.indexOf("git");
  if (
    git < 0 ||
    before?.endsWith("$(") ||
    !words.slice(0, git).every((token) => shellAssignment.test(token))
  ) {
    return;
  }
  const action = gitOperation(words.slice(git).join(" "), directory);
  if (action?.pushesBranch && action.workdir) {
    return { branch: action.pushesBranch, directory: action.workdir };
  }
}

function sharedMaterial(submitted: string, body: string): boolean {
  const material = (body.toLowerCase().match(word) ?? []).join(" ");
  const input = (submitted.toLowerCase().match(word) ?? []).join(" ");
  return material.length >= 42 && ` ${input} `.includes(` ${material} `);
}

function editAdditions(args: CallRecord["args"]): string | undefined {
  const before = str(args.old_string ?? args.oldString);
  const after = str(args.new_string ?? args.newString);
  if (before !== undefined && after !== undefined) {
    const old = new Set(before.split("\n").map((line) => line.trim()));
    return after
      .split("\n")
      .filter((line) => !old.has(line.trim()))
      .join("\n");
  }
  const patch = str(args.patch ?? args.raw);
  if (patch) {
    return patch
      .split("\n")
      .filter((line) => line.startsWith("+") && !line.startsWith("+++"))
      .map((line) => line.slice(1))
      .join("\n");
  }
  return str(args.content);
}

function sameSource(left: Source, right: Source): boolean {
  return left.source === right.source && left.worker === right.worker;
}

function shingles(text: string): Set<string> {
  const output = new Set<string>();
  if (text.length < 42 || text.length > 65_536) {
    return output;
  }
  const words = text.toLowerCase().match(word) ?? [];
  for (let index = 0; index + width <= words.length; index += 1) {
    const window = words.slice(index, index + width);
    const phrase = window.join(" ");
    if (phrase.length >= 42 && new Set(window).size >= 7) {
      output.add(
        createHash("sha256").update(phrase).digest("base64url").slice(0, 20)
      );
    }
  }
  return output;
}

const width = 9;
const mergeFields = [/\bmergedAt\b/, /\bmergeCommit\b/];
const variablePrefix = /^\$/;
const literalDirectory = /^([a-zA-Z_]\w*)=(\/(?:[\w.-]+\/)*[\w.-]+)$/;
const shellAssignment = /^[a-zA-Z_]\w*=/;
const word = /[\p{L}\p{N}_]+/gu;
const traceShell =
  /\b(?:gh[ \t]+(?:api|pr)|git[ \t]+(?:-C|push)|repos\/[^/]+\/[^/]+\/pulls\/\d+\/comments)\b/;
const shellTool = /^(?:bash|exec_command|write_stdin|shell)$/;
const mergeQuery =
  /\bgh[ \t]+pr[ \t]+view[ \t]+(?:[1-9]\d*|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/[1-9]\d*)[ \t]/;
const isoTimestamp = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const commitId = /^[a-f0-9]{7,64}$/i;
const timedCommit =
  /^\s*(?:[\w -]{1,32}:[ \t]*)?[a-f0-9]{7,64}[ \t]+\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z\s*$/i;
