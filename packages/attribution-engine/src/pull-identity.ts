import { fileURLToPath } from "node:url";
import { compressedPullCreate } from "./compressed-receipts.ts";
import {
  type Artifact,
  ArtifactKind,
  artifactKey,
  stablePath,
  unquote,
} from "./evidence-terms.ts";
import { shellBody, shellFailed } from "./git-command.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import type { ResultRecord } from "./model.ts";
import { explicitHead, graphqlHeadQuery } from "./pull-head.ts";
import { resultJson } from "./result-json.ts";
import {
  type ShellSegment,
  shellDirectory,
  shellSegments,
} from "./shell-segments.ts";
import { integer, str } from "./transcript-fields.ts";

type PullCommand = {
  verb: string;
  target: Artifact;
  cwd?: string;
  repositoryOverridden: boolean;
  conflicting: boolean;
};
type CreateCommand = {
  cwd?: string;
  head?: string;
  repo?: string;
  compressed?: true;
};
type RemoteCommand = { cwd: string; action: "read" | "list" | "change" };
type WorktreeCommand = { cwd: string; path: string; branch: string };

export type PullEvidence = {
  pulls: PullCommand[];
  structuredView: boolean;
  structuredBatch: boolean;
  create?: CreateCommand;
  graphqlHeads?: boolean;
  remote?: RemoteCommand;
  worktree?: WorktreeCommand;
  invalidatedWorktrees?: readonly string[];
};

export class PullIdentity {
  private readonly remotes = new Map<string, string>();
  private readonly worktrees = new Map<string, string>();
  private readonly created = new Map<string, string | null>();
  private readonly foreign = new Set<string>();

  reset(): void {
    this.remotes.clear();
    this.worktrees.clear();
    this.created.clear();
    this.foreign.clear();
  }

  recordRemote(cwd?: string, repo?: string): void {
    const directory = capturedDirectory(cwd);
    if (directory && repo) {
      this.remotes.set(this.group(directory), repo);
    }
  }

  inspect(command: string, cwd?: string): PullEvidence | undefined {
    if (!interesting.test(command)) {
      return;
    }
    const segments = shellSegments(command, capturedDirectory(cwd));
    const pulls = segments.flatMap((segment) => {
      const pull = pullCommand(segment);
      if (!pull) {
        return [];
      }
      const repo = this.repository(pull);
      return [{ ...pull, target: { ...pull.target, repo } }];
    });
    const active = segments.filter(({ words }) => words[0] !== "cd");
    const [only] = active;
    return {
      pulls,
      structuredView: active.length === 1 && structuredView(only),
      structuredBatch: pulls.length > 1 && active.every(batchRead),
      create: creation(active),
      graphqlHeads: active.some(graphqlHeadQuery),
      remote: remoteCommand(active),
      worktree: worktreeCommand(active),
      invalidatedWorktrees: removedWorktrees(active),
    };
  }

  paidRead(command: string, cwd?: string): Artifact | undefined {
    if (!paidPullCommand.test(command)) {
      return;
    }
    return paidReadTarget(
      shellSegments(command, capturedDirectory(cwd)),
      (pull) => this.repository(pull)
    );
  }

  observe(evidence: PullEvidence, result: ResultRecord): void {
    if (result.failed || shellFailed(result)) {
      return;
    }
    for (const path of evidence.invalidatedWorktrees ?? []) {
      this.worktrees.delete(path);
    }
    if (evidence.remote?.action === "change") {
      this.invalidateRemote(evidence.remote.cwd);
    }
    if (
      evidence.remote?.action === "read" ||
      evidence.remote?.action === "list"
    ) {
      const text = shellBody(result.text);
      const url = evidence.remote.action === "list" ? listedRemote(text) : text;
      this.recordRemote(evidence.remote.cwd, githubRepository(url));
      this.recordForeignOrigin(evidence.remote, text);
    }
    if (
      evidence.worktree &&
      confirmedWorktree(evidence.worktree, result.text)
    ) {
      this.worktrees.set(
        evidence.worktree.path,
        this.group(evidence.worktree.cwd)
      );
    }
    if (evidence.create?.cwd && !evidence.create.repo) {
      const created = createdBy(evidence.create, result.text);
      if (created?.repo) {
        const key = this.creationKey(evidence.create.cwd, created.id);
        const previous = this.created.get(key);
        this.created.set(
          key,
          previous === undefined || previous === created.repo
            ? created.repo
            : null
        );
      }
    }
  }

  foreignOrigin(cwd?: string): boolean {
    const directory = capturedDirectory(cwd);
    return Boolean(directory && this.foreign.has(this.group(directory)));
  }

  private recordForeignOrigin(remote: RemoteCommand, text: string): void {
    const directory = capturedDirectory(remote.cwd);
    const url =
      remote.action === "list" ? originFetch.exec(text)?.[1] : text.trim();
    if (
      receiptFeatures.wrapperReceipts &&
      directory &&
      url &&
      !url.includes("\n") &&
      !githubRepository(url)
    ) {
      this.foreign.add(this.group(directory));
    }
  }

  private invalidateRemote(cwd: string): void {
    const group = this.group(cwd);
    this.remotes.delete(group);
    this.foreign.delete(group);
    for (const key of this.created.keys()) {
      if (key.startsWith(`${group}\0`)) {
        this.created.delete(key);
      }
    }
  }

  repositoryAt(cwd?: string): string | undefined {
    const directory = capturedDirectory(cwd);
    return directory ? this.remotes.get(this.group(directory)) : undefined;
  }

  private repository(pull: PullCommand): string | undefined {
    if (pull.target.repo || pull.repositoryOverridden || !pull.cwd) {
      return pull.target.repo;
    }
    const recorded = this.created.get(
      this.creationKey(pull.cwd, pull.target.id)
    );
    return this.remotes.get(this.group(pull.cwd)) ?? recorded ?? undefined;
  }

  private creationKey(path: string, id: string): string {
    return `${this.group(path)}\0${id}`;
  }

  private group(path: string): string {
    return this.worktrees.get(path) ?? path;
  }
}

export function pullTargets(
  evidence: PullEvidence,
  observed?: readonly Artifact[]
): Artifact[] {
  return [
    ...new Map(
      (observed ?? evidence.pulls.map(({ target }) => target)).map((target) => [
        artifactKey(target),
        target,
      ])
    ).values(),
  ];
}

export function viewIdentity(result: ResultRecord): Artifact[] | undefined {
  const observations = [shellBody(result.text), result.savedText ?? ""].map(
    resultJson
  );
  if (observations.some(({ repeatedKeys }) => repeatedKeys)) {
    return [];
  }
  const identities = observations.flatMap(({ row }) => {
    const url = str(row.url);
    if (url === undefined) {
      return [];
    }
    const target = pullUrl(url);
    return target ? [target] : [null];
  });
  if (identities.some((target) => target === null)) {
    return [];
  }
  return identities.some((target) => target !== null)
    ? identities.filter((target): target is Artifact => target !== null)
    : undefined;
}

export function batchViewIdentity(
  evidence: PullEvidence,
  result: ResultRecord
): Artifact[] | undefined {
  const visible = batchTargets(shellBody(result.text));
  if (visible.length !== evidence.pulls.length) {
    return;
  }
  const stored = result.savedText ? batchTargets(result.savedText) : undefined;
  return visible.every((target, index) => {
    const expected = evidence.pulls[index]?.target;
    return (
      expected?.id === target.id &&
      (!expected.repo || expected.repo === target.repo) &&
      (!stored || artifactKey(stored[index] ?? target) === artifactKey(target))
    );
  }) &&
    (!stored || stored.length === visible.length)
    ? visible
    : [];
}

function batchTargets(value: string): Artifact[] {
  return value.split("\n").flatMap((line) => {
    const { row } = resultJson(line);
    const target = pullUrl(str(row.url) ?? "");
    return target && String(integer(row.number)) === target.id ? [target] : [];
  });
}

export function githubRepository(value?: string): string | undefined {
  return githubRemote.exec(value?.trim() ?? "")?.[1]?.toLowerCase();
}

export function pullSnapshotSource(command: string, target: Artifact): boolean {
  const segments = shellSegments(command);
  const variables = new Set(
    segments.flatMap(({ words, before }) => {
      const name =
        words[0] === "gh"
          ? variableAssignment.exec(before ?? "")?.[1]
          : undefined;
      return name ? [name] : [];
    })
  );
  return segments.every((segment) =>
    snapshotSourceSegment(segment, target, variables)
  );
}

function snapshotSourceSegment(
  segment: ShellSegment,
  target: Artifact,
  variables: ReadonlySet<string>
): boolean {
  const [command, group, verb] = segment.words;
  if (command === "gh") {
    if (group === "api") {
      return (
        verb === "graphql" && snapshotGraphql(segment.words.slice(3), target)
      );
    }
    const pull = pullCommand(segment);
    return (
      group === "pr" &&
      (verb === "view" || verb === "checks") &&
      pull?.target.id === target.id &&
      !pull.conflicting &&
      (!pull.target.repo || pull.target.repo === target.repo)
    );
  }
  if (command === "echo") {
    return (
      segment.words.length === 2 &&
      !!group &&
      snapshotEcho.test(group) &&
      [...group.matchAll(snapshotVariable)].every((match) =>
        variables.has(match[1] ?? "")
      )
    );
  }
  return snapshotControls.has(command ?? "");
}

function snapshotGraphql(words: readonly string[], target: Artifact): boolean {
  const [flag, argument] = words;
  if (flag !== "-f" || !argument?.startsWith("query=")) {
    return false;
  }
  const pull = graphqlPull(argument);
  return pull?.repo === target.repo && pull?.id === target.id;
}

function graphqlPull(argument: string): Artifact | undefined {
  const query = unquote(argument.slice(6));
  const match = snapshotQuery.exec(query);
  if (
    match?.[1] !== undefined &&
    match[2] !== undefined &&
    match[3] !== undefined &&
    !snapshotExtraTarget.test(query.slice(match[0].length)) &&
    !separateGraphqlOperation.test(query.slice(match[0].length))
  ) {
    return {
      kind: ArtifactKind.PullRequest,
      repo: `${match[1]}/${match[2]}`.toLowerCase(),
      id: match[3],
    };
  }
}

export function pullApiRead(command: string): Artifact | undefined {
  if (!apiCommand.test(command)) {
    return;
  }
  const segments = shellSegments(command).filter(
    ({ words }) => words[0] !== "cd"
  );
  const words = segments[0]?.words;
  if (!(segments.length === 1 && words?.slice(0, 2).join(" ") === "gh api")) {
    return;
  }
  return apiPullTarget(words.slice(2));
}

function apiPullTarget(args: readonly string[]): Artifact | undefined {
  if (args.some((word) => apiWriteInput.test(word))) {
    return;
  }
  const methods = args.flatMap((word, index) => {
    const flag = apiMethod.exec(word);
    return flag ? [flag[1] ?? args[index + 1]] : [];
  });
  if (methods.length > 1 || methods.some((method) => method !== "GET")) {
    return;
  }
  return matchedPull(apiPull.exec(args[0] ?? ""));
}

function matchedPull(match: RegExpExecArray | null): Artifact | undefined {
  const repo = match?.[1];
  const id = match?.[2];
  if (repo && id) {
    return { kind: ArtifactKind.PullRequest, repo: repo.toLowerCase(), id };
  }
}

export function pullUrl(value: string): Artifact | undefined {
  const match = publicPull.exec(value);
  if (match?.[1] && match[2]) {
    return {
      id: match[2],
      repo: match[1].toLowerCase(),
      kind: ArtifactKind.PullRequest,
    };
  }
}

function pullCommand({ cwd, words }: ShellSegment): PullCommand | undefined {
  const prefix = ghPrefix(words);
  const gh = words[prefix];
  if (gh !== "gh" || words[prefix + 1] !== "pr") {
    return;
  }
  const verb = words[prefix + 2];
  if (!(verb && numberedVerbs.has(verb))) {
    return;
  }
  const flags = words.slice(prefix + 3);
  const selected = pullArguments(flags);
  const operand = selected.operand
    ? pullOperandIdentity(selected.operand)
    : undefined;
  if (!operand) {
    return;
  }
  const repo = selected.repos[0] ?? operand.repo;
  return {
    verb,
    cwd,
    target: { ...operand, repo },
    repositoryOverridden: selected.present || prefix > 0,
    conflicting:
      new Set([...selected.repos, operand.repo].filter(Boolean)).size > 1,
  };
}

export function ghPrefix(words: readonly string[]): number {
  const prefix = words.findIndex((word) => !environmentAssignment.test(word));
  return Math.max(0, prefix);
}

function pullOperandIdentity(value: string): Artifact | undefined {
  const qualified = qualifiedPull.exec(value);
  if (qualified?.[1] && qualified[2]) {
    return {
      kind: ArtifactKind.PullRequest,
      id: qualified[2],
      repo: qualified[1].toLowerCase(),
    };
  }
  return (
    pullUrl(value) ??
    (pullNumber.test(value)
      ? {
          kind: ArtifactKind.PullRequest,
          id: value.startsWith("#") ? value.slice(1) : value,
        }
      : undefined)
  );
}

function pullArguments(args: readonly string[]): {
  operand?: string;
  present: boolean;
  repos: string[];
} {
  let present = false;
  let operand: string | undefined;
  const repos: string[] = [];
  const words = args.values();
  for (const word of words) {
    const flag = repoFlag.exec(word);
    if (flag) {
      present = true;
      const raw = flag[1] ?? words.next().value;
      const repo = repoName.exec(raw ?? "")?.[1];
      if (repo) {
        repos.push(repo.toLowerCase());
      }
    } else if (flagsWithValues.has(word)) {
      words.next();
    } else if (word === "--") {
      operand ??= words.next().value;
      break;
    } else if (!word.startsWith("-")) {
      operand ??= word;
    }
  }
  return { operand, present, repos };
}

function structuredView(segment: ShellSegment | undefined): boolean {
  const words = segment?.words;
  if (!(segment && words && pullCommand(segment)) || words[2] !== "view") {
    return false;
  }
  const fields = words[words.indexOf("--json") + 1];
  return (
    words.includes("--json") &&
    !!fields?.split(",").includes("url") &&
    !words.some((word) => filteredView.test(word))
  );
}

function batchRead(segment: ShellSegment): boolean {
  if (structuredView(segment)) {
    const fields = segment.words[segment.words.indexOf("--json") + 1];
    return fields?.split(",").includes("number") === true;
  }
  const header = segment.words.slice(0, 3).join(" ");
  return (
    segment.words.join(" ") ===
      "gh repo view --json nameWithOwner --jq .nameWithOwner" ||
    (header === "gh pr list" &&
      segment.words.includes("--json") &&
      !segment.words.some((word) => filteredView.test(word)))
  );
}

function creation(
  segments: readonly ShellSegment[]
): CreateCommand | undefined {
  const pipeline = segments.at(-1);
  const tail =
    pipeline?.before === "|" && pipeline.words.join(" ") === "tail -2";
  const candidate = segments.at(tail ? -2 : -1);
  const words = candidate && pullCreateWords(candidate.words);
  if (
    candidate &&
    words &&
    !words.includes("--dry-run") &&
    segments.filter(({ words: part }) => pullCreateWords(part) !== undefined)
      .length === 1
  ) {
    const repos = pullArguments(words.slice(3)).repos;
    if (repos.length <= 1) {
      return {
        cwd: candidate.cwd,
        repo: repos[0],
        head: explicitHead(words),
        ...(candidate.compressed && { compressed: true }),
      };
    }
  }
}

export function pullCreateWords(
  words: readonly string[]
): readonly string[] | undefined {
  const [binary, script, seconds] = words;
  const bounded =
    binary === "node" &&
    boundedVibe.test(script ?? "") &&
    boundedSeconds.test(seconds ?? "");
  const command = bounded ? words.slice(3) : words;
  if (command.slice(0, 3).join(" ") === "gh pr create") {
    return command;
  }
}

const boundedVibe = /^\/[\w./-]+\/skills\/vibe\/scripts\/run-bounded\.mjs$/;
const boundedSeconds = /^[1-9]\d{0,3}$/;

export function compressedCreatedPull(
  text: string,
  repo?: string
): Artifact | undefined {
  const created = compressedPullCreate(text);
  if (!created) {
    return;
  }
  if (created.url) {
    const pull = pullUrl(created.url);
    return pull?.id === created.number && (!repo || pull.repo === repo)
      ? pull
      : undefined;
  }
  return repo
    ? { id: created.number, repo, kind: ArtifactKind.PullRequest }
    : undefined;
}

function createdBy(create: CreateCommand, text: string): Artifact | undefined {
  return (
    createdPull(text) ??
    (create.compressed ? compressedCreatedPull(text) : undefined)
  );
}

export function createdPull(text: string): Artifact | undefined {
  const lines = text.trim().split("\n");
  const target = pullUrl(lines.at(-1)?.trim() ?? "");
  return target && lines.filter((line) => pullUrl(line.trim())).length === 1
    ? target
    : undefined;
}

function remoteCommand(
  segments: readonly ShellSegment[]
): RemoteCommand | undefined {
  for (const segment of segments) {
    const git = gitSegment(segment);
    if (!git) {
      continue;
    }
    if (segments.length === 1 && remoteReads.has(git.args.join(" "))) {
      return { cwd: git.cwd, action: "read" };
    }
    if (segments.length === 1 && git.args.join(" ") === "remote -v") {
      return { cwd: git.cwd, action: "list" };
    }
    if (remoteChanges.test(git.args.join(" "))) {
      return { cwd: git.cwd, action: "change" };
    }
  }
}

function removedWorktrees(segments: readonly ShellSegment[]): string[] {
  return segments.flatMap((segment) => {
    const git = gitSegment(segment);
    if (
      !(
        git?.args[0] === "worktree" &&
        removedWorktreeVerbs.has(git.args[1] ?? "")
      )
    ) {
      return [];
    }
    const raw = git.args.slice(2).find((word) => !word.startsWith("-"));
    const path = shellDirectory(raw, git.cwd);
    return path ? [path] : [];
  });
}

function worktreeCommand(
  segments: readonly ShellSegment[]
): WorktreeCommand | undefined {
  for (const segment of segments) {
    const git = gitSegment(segment);
    if (git?.args.slice(0, 2).join(" ") !== "worktree add") {
      continue;
    }
    const [flag, branch, raw, source] = git.args.slice(2);
    const path = shellDirectory(raw, git.cwd);
    if (flag === "-b" && branch && path && source?.startsWith("origin/")) {
      return { cwd: git.cwd, path, branch };
    }
  }
}

function gitSegment({
  cwd,
  words,
}: ShellSegment): { cwd: string; args: readonly string[] } | undefined {
  if (words[0] !== "git") {
    return;
  }
  const change = words[1] === "-C";
  const directory = change ? stablePath(words[2] ?? "", cwd) : cwd;
  if (directory) {
    return { cwd: directory, args: words.slice(change ? 3 : 1) };
  }
}

function confirmedWorktree(worktree: WorktreeCommand, output: string): boolean {
  return (
    output.includes(`branch '${worktree.branch}' set up to track 'origin/`) ||
    output.split("\n").includes(`## ${worktree.branch}`) ||
    freshWorktree.test(output)
  );
}

function listedRemote(text: string): string | undefined {
  const urls = [...text.matchAll(fetchRemote)].map((match) => match[1]);
  const repos = new Set(
    urls.map((url) => githubRemote.exec(url ?? "")?.[1]?.toLowerCase())
  );
  return repos.size === 1 && !repos.has(undefined) ? urls[0] : undefined;
}

export function capturedDirectory(cwd?: string): string | undefined {
  if (!cwd?.startsWith("file://")) {
    return stablePath(cwd ?? "");
  }
  try {
    return fileURLToPath(cwd);
  } catch {
    return;
  }
}

const snapshotControls = new Set([
  "cd",
  "for",
  "seq",
  "do",
  "done",
  "[",
  "break",
  "sleep",
]);
const variableAssignment = /^([A-Za-z_]\w*)=\$\($/;
const snapshotVariable = /\$([A-Za-z_]\w*)/g;
const snapshotEcho =
  /^(?:\$\(date \+%H:%M\) )?\$[A-Za-z_]\w*(?: \$[A-Za-z_]\w*)*$/;
const snapshotExtraTarget = /\b(?:repository|pullRequest)\s*\(/;
const snapshotQuery =
  /^query\s*\{\s*repository\(owner:\s*"([\w.-]+)",\s*name:\s*"([\w.-]+)"\)\s*\{\s*pullRequest\(number:\s*([1-9]\d*)\)/;
const apiCommand = /\bgh\s+api\s/;
const apiWriteInput = /^(?:-f|-F|--raw-field|--field|--input)(?:=|$)|^-[fF].+/;
const apiMethod = /^(?:-X|--method)(?:=?([A-Z]+))?$/;
const apiPull =
  /^\/?repos\/([\w.-]+\/[\w.-]+)\/pulls\/([1-9]\d*)(?:\/(?:comments|commits|files|reviews))?(?:\?[\w=&%-]+)?$/;
const interesting =
  /\b(?:gh\s+(?:pr|api)|git\s+.*(?:remote|worktree|config))\b/;
const fetchRemote = /^\S+[ \t]+(\S+)[ \t]+\(fetch\)[ \t\r]*$/gm;
const githubRemote =
  /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i;
const originFetch = /^origin\t(\S+) \(fetch\)\r?$/m;
const publicPull =
  /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)\/?$/i;
const qualifiedPull = /^([\w.-]+\/[\w.-]+)#([1-9]\d*)$/;
const pullNumber = /^#?[1-9]\d*$/;
const freshWorktree = /(?:^|\n)HEAD is now at [\da-f]{7,64} /;
const repoFlag = /^(?:-R|--repo)(?:=(.*))?$/;
const repoName = /^(?:github\.com\/)?([\w.-]+\/[\w.-]+)$/i;
const environmentAssignment = /^[A-Za-z_]\w*=/;
const filteredView = /^(?:-q|-t|--jq|--template)(?:=|$)|^[<>]/;
const numberedVerbs = new Set([
  "checkout",
  "checks",
  "close",
  "comment",
  "diff",
  "edit",
  "lock",
  "merge",
  "ready",
  "reopen",
  "review",
  "unlock",
  "update-branch",
  "view",
]);
const flagsWithValues = new Set([
  "--repo",
  "-R",
  "--json",
  "--jq",
  "-q",
  "--template",
  "-t",
  "--body",
  "-b",
  "--body-file",
  "-F",
  "--base",
  "--title",
  "--add-label",
  "--remove-label",
  "--add-reviewer",
  "--remove-reviewer",
]);
const removedWorktreeVerbs = new Set(["remove", "move"]);
const remoteReads = new Set([
  "remote get-url origin",
  "config --get remote.origin.url",
]);
const remoteChanges =
  /^(?:remote (?:set-url|remove|rm|rename|add)\b|config .*remote\.origin\.url\b)/;

export function stoppedPullMonitor(
  id: string | undefined,
  result: ResultRecord
): Artifact | undefined {
  if (!(id && monitorId.test(id)) || result.failed || shellFailed(result)) {
    return;
  }
  const {
    command,
    message,
    task_id: taskId,
    task_type: taskType,
  } = result.data;
  const script = str(command);
  if (
    taskId !== id ||
    taskType !== "local_bash" ||
    !script ||
    message !== `Successfully stopped task: ${id} (${script})`
  ) {
    return;
  }
  const visible = resultJson(result.text);
  if (
    visible.repeatedKeys ||
    (visible.row.task_id !== undefined && visible.row.task_id !== id) ||
    (visible.row.task_type !== undefined &&
      visible.row.task_type !== taskType) ||
    (visible.row.command !== undefined && visible.row.command !== script) ||
    (visible.row.message !== undefined && visible.row.message !== message)
  ) {
    return;
  }
  return paidReadTarget(
    shellSegments(script, result.cwd),
    () => undefined,
    true
  );
}

function paidReadTarget(
  segments: readonly ShellSegment[],
  repository: (pull: PullCommand) => string | undefined,
  monitor = false
): Artifact | undefined {
  const targets: { target: Artifact; prSpecific: boolean }[] = [];
  const captured = monitor
    ? new Set(
        segments.flatMap(({ words, before }) => {
          const variable =
            words[0] === "gh" && variableAssignment.exec(before ?? "")?.[1];
          return variable ? [variable] : [];
        })
      )
    : undefined;
  for (const [index, segment] of segments.entries()) {
    const [command, group, verb, ...args] = segment.words;
    if (command !== "gh") {
      if (!paidReadControl(segment, segments[index + 1], captured)) {
        return;
      }
      continue;
    }
    if (group === "api") {
      const candidate = paidApiTarget([verb ?? "", ...args]);
      if (!candidate) {
        return;
      }
      targets.push(candidate);
      continue;
    }
    const parsed = pullCommand(segment);
    if (
      group !== "pr" ||
      !verb ||
      !paidReadVerbs.has(verb) ||
      !parsed ||
      parsed.conflicting ||
      !paidReadArguments(args, true)
    ) {
      return;
    }
    targets.push({
      target: { ...parsed.target, repo: repository(parsed) },
      prSpecific: true,
    });
  }
  const qualified = targets.find(({ prSpecific }) => prSpecific)?.target;
  if (
    qualified?.repo &&
    targets.every(
      ({ target }) =>
        target.id === qualified.id && target.repo === qualified.repo
    )
  ) {
    return qualified;
  }
}

function paidApiTarget(
  args: readonly string[]
): { target: Artifact; prSpecific: boolean } | undefined {
  const [path, option, query, ...suffix] = args;
  if (path === "graphql") {
    const target =
      option === "-f" &&
      query?.startsWith("query=") &&
      paidReadArguments(suffix)
        ? graphqlPull(query)
        : undefined;
    return target ? { target, prSpecific: true } : undefined;
  }
  if (!paidReadArguments(args.slice(1))) {
    return;
  }
  const pull = apiPullTarget(args);
  if (pull) {
    return { target: pull, prSpecific: true };
  }
  const issue = matchedPull(issueComments.exec(path ?? ""));
  if (issue) {
    return { target: issue, prSpecific: false };
  }
}

function paidReadArguments(
  args: readonly string[],
  requiresOperand = false
): boolean {
  let operand = requiresOperand;
  const words = args.values();
  for (const word of words) {
    if (paidReadValueFlags.has(word)) {
      const value = words.next().value;
      if (value === undefined || unsafeReadArgument.test(value)) {
        return false;
      }
    } else if (operand && pullOperandIdentity(word)) {
      operand = false;
    } else if (!paidReadSwitches.has(word)) {
      return false;
    }
  }
  return !operand;
}

function paidReadControl(
  { words, before }: ShellSegment,
  next: ShellSegment | undefined,
  captured: ReadonlySet<string> | undefined
): boolean {
  const [command, argument] = words;
  if (command === "cd") {
    return words.length === 2;
  }
  if (command === "echo") {
    const value = argument ?? "";
    return (
      words.length === 2 &&
      (separatorEcho.test(value) ||
        (captured !== undefined &&
          monitorEcho.test(value) &&
          [...value.matchAll(snapshotVariable)].every((match) =>
            captured.has(match[1] ?? "")
          )))
    );
  }
  if (!(captured && command)) {
    return false;
  }
  return (
    monitorControls.has(command) ||
    (words.length === 1 &&
      (monitorAssignment.test(command) ||
        (before === "|" && next?.before === ")" && monitorCase.test(command))))
  );
}

const paidPullCommand = /\bgh\s+(?:pr|api)\s/;
const paidReadVerbs = new Set(["view", "checks", "diff"]);
const paidReadValueFlags = new Set([
  "-R",
  "--repo",
  "--json",
  "--jq",
  "-q",
  "--template",
  "-t",
]);
const paidReadSwitches = new Set([
  "2>&1",
  "2>/dev/null",
  "--paginate",
  "--comments",
  "--name-only",
  "--patch",
]);
const unsafeReadArgument = /^[<>]|\$\(|`/;
const separateGraphqlOperation =
  /\b(?:mutation|subscription|query)\s*(?:[A-Za-z_][\w]*\s*)?\{/;
const issueComments =
  /^\/?repos\/([\w.-]+\/[\w.-]+)\/issues\/([1-9]\d*)\/comments(?:\?[\w=&%-]+)?$/;
const separatorEcho = /^[\s=._:-]+$/;
const monitorId = /^[\w-]{1,128}$/;
const monitorAssignment = /^[A-Za-z_]\w*=[~./\w-]+$/;
const monitorEcho =
  /^(?:\$\(date (?:-u )?\+%H:%M(?::%S)?\) )?\$[A-Za-z_]\w*(?: \$[A-Za-z_]\w*)*$/;
const monitorCase = /^[*?"'\w:-]+$/;
const monitorControls = new Set([...snapshotControls, "case", "esac", "tee"]);
