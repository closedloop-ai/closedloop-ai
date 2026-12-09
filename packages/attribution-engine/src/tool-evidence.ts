import { z } from "zod";
import {
  literalCommitCommand,
  literalCommitDirectory,
} from "./branch-writes.ts";
import {
  DocumentApiAction,
  type DocumentApiCall,
  documentApiCall,
} from "./document-api-call.ts";
import { operationKind } from "./effect-receipts.ts";
import {
  type Artifact,
  ArtifactKind,
  artifactKey,
  artifactSlug,
  stablePath,
  type Terms,
  terms,
  unquote,
} from "./evidence-terms.ts";
import { quietCommitDirectory } from "./git-effects.ts";
import { Operation } from "./graph-model.ts";
import type { CallRecord, ResultRecord } from "./model.ts";
import { withoutCompressor } from "./output-compressor.ts";
import {
  capturedDirectory,
  compressedCreatedPull,
  type PullEvidence,
  type PullIdentity,
  pullApiRead,
  pullTargets,
  pullUrl,
} from "./pull-identity.ts";
import { resultJson } from "./result-json.ts";
import { isTypedReview, typedReviewTarget } from "./review-evidence.ts";
import { shellLiterals, withoutLiteralInput } from "./shell-literal.ts";
import {
  items,
  object,
  str,
  structure,
  textContent,
} from "./transcript-fields.ts";
import { type GitOperation, gitOperation } from "./worktree.ts";

type Probe = {
  directory?: string;
  documentApi?: DocumentApiCall;
  commitCommand?: true;
  bytes: number;
  content: string;
  evidence: Terms;
  git?: GitOperation;
  operation: Operation;
  paidPull?: Artifact;
  pull?: PullEvidence;
  pullTargets?: Artifact[];
  target?: Artifact;
  threadRefs: string[];
};

export function probeCall(call: CallRecord, identity: PullIdentity): Probe {
  const args = call.args;
  const command = commandText(args.command ?? args.cmd);
  const content = valuesText(args);
  const directory = capturedDirectory(
    str(args.workdir ?? args.cwd) ?? call.cwd
  );
  const evidence = terms(content, directory);
  addFilePaths(evidence, args, directory);
  const executable = executableCommand(args.command ?? args.cmd, command);
  const pull = identity.inspect(executable, directory);
  const numbered = pull ? pullTargets(pull) : [];
  const directRead = pullApiRead(executable);
  if (directRead) {
    numbered.push(directRead);
  }
  const paidRead = directShellTool.test(call.name)
    ? identity.paidRead(executable, directory)
    : undefined;
  const api = directDocumentCall(call.name, executable, directory);
  const role = callRole(
    call.name,
    command,
    numbered.length > 0 || paidRead !== undefined,
    api
  );
  let target: Artifact | undefined = numbered[0];
  if (isTypedReview(call.name)) {
    target = typedReviewTarget(call.name, args);
  } else if (!numbered.length) {
    target =
      apiTarget(api) ?? explicitTarget(evidence.artifacts, args, command, role);
  }
  return {
    bytes: Buffer.byteLength(content),
    content,
    documentApi: api,
    directory: literalCommitDirectory(executable, directory) ?? directory,
    evidence,
    git: gitOperation(executable, directory),
    commitCommand:
      commitIntent(call.name, executable, directory) ??
      (directShellTool.test(call.name) &&
      quietCommitDirectory(executable, directory)
        ? true
        : undefined),
    operation: role,
    paidPull: role === Operation.Lookup ? paidRead : undefined,
    pull,
    pullTargets: numbered.length > 1 ? numbered : undefined,
    target: numbered.length > 1 ? undefined : target,
    threadRefs: threadRefs(args),
  };
}

function addFilePaths(
  evidence: Terms,
  args: CallRecord["args"],
  directory?: string
): void {
  for (const value of [
    args.file_path,
    args.filePath,
    args.path,
    ...Object.keys(object(args.changes)),
  ]) {
    const raw = str(value);
    const path = raw ? stablePath(raw, directory) : undefined;
    if (path && !evidence.paths.includes(path)) {
      evidence.paths.push(path);
    }
  }
}

export function probeResult(result: ResultRecord): {
  agentRoster?: string[] | null;
  backgroundTask?: string;
  content: string;
  evidence: Terms;
  failed: boolean;
  threadRefs: string[];
} {
  const payload = resultPayload(result);
  const content = result.text || valuesText(payload);
  const task = str(payload.taskId ?? payload.task_id);
  return {
    agentRoster: readRoster(result, payload.agent_ids),
    backgroundTask: task && taskId.test(task) ? task : undefined,
    content,
    evidence: terms(content, result.cwd),
    failed:
      result.failed === true ||
      payload.isError === true ||
      payload.is_error === true ||
      payload.success === false ||
      Boolean(payload.error || payload.errors || payload.interrupted) ||
      payload.status === "failed" ||
      failureText.test(result.text.slice(0, 240)),
    threadRefs: threadRefs(payload),
  };
}

export function sameRoster(
  left: readonly string[],
  right: readonly string[]
): boolean {
  return (
    left.length === right.length &&
    left.every((id, index) => right[index] === id)
  );
}

function readRoster(
  result: ResultRecord,
  value: unknown
): string[] | null | undefined {
  if (value === undefined) {
    return;
  }
  const roster = agentRoster.safeParse(value).data;
  if (!roster || new Set(roster).size !== roster.length) {
    return;
  }
  const visible = resultJson(result.text);
  const saved = resultJson(result.savedText ?? "");
  for (const view of [
    visible,
    saved,
    { row: result.data, repeatedKeys: false },
  ]) {
    if (view.repeatedKeys) {
      return null;
    }
    for (const candidate of [
      view.row.agent_ids,
      object(view.row.structuredContent).agent_ids,
    ]) {
      if (
        candidate !== undefined &&
        !sameRoster(roster, agentRoster.safeParse(candidate).data ?? [])
      ) {
        return null;
      }
    }
  }
  return roster;
}

export function resultPayload(result: ResultRecord): Record<string, unknown> {
  const parsed = structure(result.text);
  const structured = object(
    result.data.structuredContent ?? parsed.structuredContent
  );
  return { ...parsed, ...result.data, ...structured };
}

export function pullCreation(command: string): PullCreation | undefined {
  const value = withoutCompressor(command).trim();
  if (!createPull.test(value)) {
    return;
  }
  const compressed: PullCreation =
    value === command.trim() ? {} : { compressed: true };
  const header = withoutLiteralInput(value);
  const words = shellLiterals(header);
  if (words?.length && !words.some(({ redirects }) => redirects)) {
    const args = words.map(({ value: word }) => unquote(word));
    const flag = args.findLastIndex(
      (word) => word === "-R" || word === "--repo" || word.startsWith("--repo=")
    );
    if (flag < 0) {
      return compressed;
    }
    const repo = args[flag]?.startsWith("--repo=")
      ? args[flag]?.slice(7)
      : args[flag + 1];
    if (repo && repoName.test(repo)) {
      return { repo: repo.toLowerCase(), ...compressed };
    }
  }
}

export function returnedPullRequest(
  text: string,
  creation?: PullCreation
): Artifact | undefined {
  return (
    pullUrl(text.trim()) ??
    (creation?.compressed
      ? compressedCreatedPull(text, creation.repo)
      : undefined)
  );
}

type PullCreation = { repo?: string; compressed?: true };

export function mergeTerms(left: Terms, right: Terms): Terms {
  const artifacts = new Map(
    [...left.artifacts, ...right.artifacts].map((artifact) => [
      artifactKey(artifact),
      artifact,
    ])
  );
  return {
    artifacts: [...artifacts.values()],
    names: [...new Set([...left.names, ...right.names])],
    paths: [...new Set([...left.paths, ...right.paths])],
  };
}

function commandText(value: unknown): string {
  return (
    str(value) ??
    items(value)
      .map(str)
      .filter((word) => word !== undefined)
      .join(" ")
  );
}

export function executableCommand(
  raw: unknown,
  text = commandText(raw)
): string {
  const [program, flags, script] = items(raw).map(str);
  return program &&
    shellWrapper.test(program) &&
    flags &&
    shellFlags.test(flags) &&
    script !== undefined
    ? script
    : text;
}

function explicitTarget(
  refs: readonly Artifact[],
  args: Record<string, unknown>,
  command: string,
  role: Operation
): Artifact | undefined {
  for (const field of [
    args.slug,
    args.issue_slug,
    args.document_slug,
    args.feature_slug,
    args.issue,
    args.document,
    args.target_slug,
  ]) {
    const raw = str(field);
    const match = raw ? artifactSlug(raw) : undefined;
    if (match) {
      return match;
    }
  }
  const pull = prCommand.exec(command);
  if (pull?.[1]) {
    return {
      kind: ArtifactKind.PullRequest,
      id: pull[1],
    };
  }
  if (
    (role === Operation.Lookup ||
      role === Operation.Review ||
      role === Operation.Status) &&
    refs.length === 1
  ) {
    return refs[0];
  }
}

function callRole(
  name: string,
  command: string,
  numbered: boolean,
  api: DocumentApiCall | undefined
): Operation {
  if (api?.action === DocumentApiAction.Read) {
    return Operation.Lookup;
  }
  if (api || operationKind(name) === DocumentApiAction.Delete) {
    return Operation.Mutate;
  }
  return toolOperation(name, command, numbered);
}

function directDocumentCall(
  name: string,
  command: string,
  cwd?: string
): DocumentApiCall | undefined {
  if (directShellTool.test(name)) {
    return documentApiCall(command, cwd);
  }
}

function apiTarget(api: DocumentApiCall | undefined): Artifact | undefined {
  return api ? artifactSlug(api.identifier) : undefined;
}

function toolOperation(
  name: string,
  command: string,
  numbered: boolean
): Operation {
  const key =
    name.toLowerCase().split("__").at(-1)?.replace(hyphens, "_") ?? "";
  if (
    key === "read" ||
    key === "read_file" ||
    key === "grep" ||
    key === "glob"
  ) {
    return Operation.Read;
  }
  if (editName.test(key)) {
    return Operation.Edit;
  }
  if (launchName.test(key) || cliLaunch.test(command)) {
    return Operation.Launch;
  }
  if (waitName.test(key)) {
    return Operation.Wait;
  }
  if (statusName.test(key)) {
    return Operation.Status;
  }
  if (
    isTypedReview(name) ||
    reviewName.test(key) ||
    reviewCommand.test(command)
  ) {
    return Operation.Review;
  }
  if (mutationName.test(key) || prMutation.test(command)) {
    return Operation.Mutate;
  }
  if (lookupName.test(key) || numbered || prCommand.test(command)) {
    return Operation.Lookup;
  }
  return command ? Operation.Shell : Operation.Other;
}

function valuesText(value: unknown): string {
  const values: string[] = [];
  const pending = [value];
  while (pending.length) {
    const next = pending.pop();
    const text = str(next);
    if (text) {
      values.push(text);
      continue;
    }
    const children = Array.isArray(next)
      ? next
      : Object.entries(object(next))
          .filter(([key]) => !setupKeys.has(key))
          .map(([, child]) => child);
    for (let i = children.length - 1; i >= 0; i -= 1) {
      pending.push(children[i]);
    }
  }
  return values.join("\n");
}

function threadRefs(data: Record<string, unknown>): string[] {
  const list = [
    data.agentId,
    data.agent_id,
    data.agent_thread_id,
    data.thread_id,
    data.child_session_id,
    data.session_id,
    data.recipient,
    data.target,
    ...items(data.receiver_thread_ids),
    ...items(data.ids),
    ...items(data.targets),
    ...items(data.agent_ids),
  ];
  const ids = list
    .map(str)
    .filter((id): id is string => id !== undefined && threadId.test(id));
  const path = str(data.agent_path);
  if (path && agentPath.test(path)) {
    ids.push(path);
  }
  const task = str(data.task_id ?? data.taskId);
  if (task && taskId.test(task)) {
    ids.push(task);
  }
  return [...new Set(ids)];
}

export function resultText(output: unknown): string {
  return textContent(object(output).content ?? output);
}

const directShellTool =
  /^(?:bash|exec|exec_command|shell_command|terminal_exec|local_shell_call)$/i;
const shellWrapper = /(?:^|\/)(?:bash|sh|zsh)$/;
const shellFlags = /^-(?:l?c|cl)$/;
const hyphens = /-/g;
const setupKeys = new Set([
  "schema",
  "input_schema",
  "inputSchema",
  "tool_schema",
  "tools",
  "parameters",
]);
const failureText =
  /^(?:error\b|fatal:|permission denied|operation not permitted|tool execution failed|<tool_use_error>)/i;
const editName =
  /^(?:edit|write|multiedit|apply_patch|filechange|file_change|notebookedit|write_file|replace_file)$/;
const launchName =
  /^(?:agent|task|spawn_agent|spawn_subagent|launch_agent|subagentactivity)$/;
const waitName =
  /^(?:wait|wait_agent|wait_for_agent|taskoutput|wait_for_job|poll)$/;
const statusName =
  /^(?:sendmessage|send_message|send_input|message_agent|send_status|status_report)$/;
const reviewName =
  /(?:^|_)(?:review_pull_request|review_pr|submit_review|create_review)(?:$|_)/;
const mutationName =
  /^(?:(?:update|create|edit|write|patch|publish|save|transition|set|change|add)_(?:document|issue|feature|artifact|spec|plan|prd|ticket)(?:_|$)|(?:document|issue|feature|artifact|ticket)_(?:update|create|write|set)(?:_|$))/;
const lookupName =
  /^(?:(?:get|read|list|search|query|find|fetch)(?:_|$)|ticket_detail|code_snippet)/;
const prCommand =
  /\bgh\s+pr\s+(?:view|diff|checks|comment|edit|review|merge|ready|checkout)\s+#?(\d{1,9})\b/i;
const reviewCommand = /\bgh\s+pr\s+review\b/i;
const prMutation = /\bgh\s+pr\s+(?:create|edit|comment|merge|ready)\b/i;
const createPull = /^gh[ \t]+pr[ \t]+create(?:[ \t]|$)/;
const repoName = /^[\w.-]+\/[\w.-]+$/;
const cliLaunch = /(?:^|[;&|]\s*)(?:claude\s+-p|codex\s+exec)\b/i;
const threadId =
  /^(?:[\da-f]{7,64}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i;
const agentRoster = z.array(z.string().regex(threadId)).min(2);

const taskId = /^[\w-]{1,128}$/;

const agentPath = /^\/[\w./-]{1,200}$/;

function commitIntent(
  tool: string,
  command: string,
  cwd?: string
): true | undefined {
  if (directShellTool.test(tool) && literalCommitCommand(command, cwd)) {
    return true;
  }
}
