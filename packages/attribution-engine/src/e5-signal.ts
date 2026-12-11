import { isAbsolute, resolve, sep } from "node:path";
import { type Artifact, ArtifactKind, artifactKey } from "./evidence-terms.ts";
import { type Node, Operation } from "./graph-model.ts";
import { tiedObjects } from "./last-write-reads.ts";
import { ghPrefix, pullUrl } from "./pull-identity.ts";
import { commandPaths } from "./shell-handles.ts";
import { type ShellSegment, shellSegments } from "./shell-segments.ts";

export const E5Group = {
  BranchCi: "a1",
  BranchPull: "a2",
  BranchMerge: "a3",
  WorktreeFiles: "a4",
  Neutral: "b",
  Other: "c",
} as const;
export type E5Group = (typeof E5Group)[keyof typeof E5Group];

export const E5Signal = {
  BranchCi: "branch_ci",
  BranchPull: "branch_pull",
  BranchMerge: "branch_merge",
  WorktreeFiles: "worktree_files",
  UntiedCi: "untied_ci",
  UntiedPull: "untied_pull",
  UntiedMerge: "untied_merge",
  OtherGithub: "other_github",
  NamesBranch: "names_branch",
  OutsideFiles: "outside_files",
  NoCall: "no_call",
  Launch: "launch",
  UnstartedWait: "unstarted_wait",
  OtherTool: "other_tool",
} as const;
export type E5Signal = (typeof E5Signal)[keyof typeof E5Signal];

export const E5Neutral = {
  Tests: "tests",
  GitRead: "git_read",
  Search: "search",
  OtherShell: "other_shell",
} as const;
export type E5Neutral = (typeof E5Neutral)[keyof typeof E5Neutral];

export type E5Verdict = {
  group: E5Group;
  signals: E5Signal[];
  neutral?: E5Neutral;
  tool?: string;
};

export type E5Input = {
  call: Node | undefined;
  starter: Node | undefined;
  calls: readonly Node[];
  branch: Artifact;
  directories: readonly string[];
  close: number;
};

type Context = {
  tied: ReturnType<typeof tiedObjects>;
  branch: Artifact;
  directories: readonly string[];
};

export function paidGroups(files: boolean): ReadonlySet<E5Group> {
  return new Set<E5Group>([
    E5Group.BranchCi,
    E5Group.BranchPull,
    E5Group.BranchMerge,
    ...(files ? [E5Group.WorktreeFiles] : []),
  ]);
}

export function classifyE5(input: E5Input): E5Verdict {
  const { call, starter } = input;
  if (!call) {
    return verdict([E5Signal.NoCall]);
  }
  if (call.operation === Operation.Launch) {
    return verdict([E5Signal.Launch], undefined, call.tool);
  }
  const waits = call.waitCell !== undefined || call.pollSession !== undefined;
  if (waits && !starter) {
    return verdict([E5Signal.UnstartedWait], undefined, call.tool);
  }
  const source = waits && starter ? starter : call;
  const context: Context = {
    tied: tiedObjects(input.calls, input.branch, input.close),
    branch: input.branch,
    directories: input.directories,
  };
  const segments = source.e5Command
    ? shellSegments(source.e5Command, baseDirectory(source))
    : [];
  const signals = new Set<E5Signal>(
    segments.flatMap((segment) => segmentSignals(segment, context))
  );
  for (const signal of objectSignals(source, context, signals)) {
    signals.add(signal);
  }
  const paths = source.e5Command
    ? segments.flatMap(segmentPaths)
    : source.evidence.paths;
  for (const signal of pathSignals(paths, context.directories)) {
    signals.add(signal);
  }
  if (!(signals.size || source.e5Command)) {
    signals.add(E5Signal.OtherTool);
  }
  return verdict(
    [...signals],
    source.e5Command ? neutralKind(source, segments) : undefined,
    source.tool
  );
}

function verdict(
  signals: E5Signal[],
  neutral?: E5Neutral,
  tool?: string
): E5Verdict {
  const group = firstGroup(signals);
  return {
    group,
    signals,
    ...(group === E5Group.Neutral && neutral && { neutral }),
    ...(group === E5Group.Other && tool && { tool }),
  };
}

function firstGroup(signals: readonly E5Signal[]): E5Group {
  const order: [E5Signal, E5Group][] = [
    [E5Signal.BranchCi, E5Group.BranchCi],
    [E5Signal.BranchPull, E5Group.BranchPull],
    [E5Signal.BranchMerge, E5Group.BranchMerge],
    [E5Signal.WorktreeFiles, E5Group.WorktreeFiles],
  ];
  const found = order.find(([signal]) => signals.includes(signal));
  if (found) {
    return found[1];
  }
  return signals.length ? E5Group.Other : E5Group.Neutral;
}

function baseDirectory(call: Node): string | undefined {
  return typeof call.workdir === "string" ? call.workdir : call.cwd;
}

function segmentSignals(segment: ShellSegment, context: Context): E5Signal[] {
  const words = commandWords(segment.words);
  if (words[0] === "git") {
    return gitNamesBranch(words, context.branch) ? [E5Signal.NamesBranch] : [];
  }
  if (words[0] !== "gh") {
    return [];
  }
  const [, family = "", action = "", ...rest] = words;
  if (family === "run") {
    return [runSignal(action, rest, context)];
  }
  if (family === "pr") {
    return pullSignals(action, rest, inside(segment.cwd, context), context);
  }
  if (family === "api") {
    return [apiSignal([action, ...rest], context)];
  }
  return [family === "workflow" ? E5Signal.UntiedCi : E5Signal.OtherGithub];
}

function runSignal(
  action: string,
  rest: readonly string[],
  { tied, branch }: Context
): E5Signal {
  if (action === "list") {
    return flagValue(rest, branchFlags) === branch.id
      ? E5Signal.BranchCi
      : E5Signal.UntiedCi;
  }
  const [run] = operands(rest);
  return run && tied.runs.has(run.toLowerCase())
    ? E5Signal.BranchCi
    : E5Signal.UntiedCi;
}

function pullSignals(
  action: string,
  rest: readonly string[],
  local: boolean,
  context: Context
): E5Signal[] {
  if (action === "list") {
    return [
      flagValue(rest, headFlags) === context.branch.id
        ? E5Signal.BranchPull
        : E5Signal.UntiedPull,
    ];
  }
  const [operand] = operands(rest);
  const tied =
    operand === undefined ? local : pullOperandTied(operand, context);
  return pullKinds(action, rest).map((kind) =>
    tied ? tiedKind[kind] : untiedKind[kind]
  );
}

function pullKinds(action: string, rest: readonly string[]): PullKind[] {
  if (action === "checks") {
    return [PullKind.Ci];
  }
  if (action === "merge") {
    return [PullKind.Merge];
  }
  const fields = flagValue(rest, jsonFlags)?.split(",");
  if (action !== "view" || !fields) {
    return [PullKind.Pull];
  }
  const checks = fields.includes(statusCheckRollup);
  const other = fields.some((field) => field !== statusCheckRollup);
  return [...(checks ? [PullKind.Ci] : []), ...(other ? [PullKind.Pull] : [])];
}

function pullOperandTied(operand: string, { tied, branch }: Context): boolean {
  const number = pullNumber.exec(operand)?.[1] ?? pullUrl(operand)?.id;
  return number ? tied.numbers.has(number) : operand === branch.id;
}

function apiSignal(args: readonly string[], context: Context): E5Signal {
  const [path = ""] = operands(args);
  const { tied } = context;
  if (path === "graphql") {
    return graphqlSignal(args, tied.numbers);
  }
  const run = apiRun.exec(path)?.[1];
  if (run) {
    return tied.runs.has(run) ? E5Signal.BranchCi : E5Signal.UntiedCi;
  }
  const checked = apiCommitChecks.exec(path);
  const sha = (checked?.[1] ?? checked?.[2])?.toLowerCase();
  if (sha) {
    return [...tied.shas].some((full) => full.startsWith(sha))
      ? E5Signal.BranchCi
      : E5Signal.UntiedCi;
  }
  if (apiCi.test(path)) {
    return E5Signal.UntiedCi;
  }
  const merge = apiMerge.exec(path)?.[1];
  if (merge) {
    return tied.numbers.has(merge)
      ? E5Signal.BranchMerge
      : E5Signal.UntiedMerge;
  }
  const pull = apiPull.exec(path)?.[1];
  if (pull) {
    return tied.numbers.has(pull) ? E5Signal.BranchPull : E5Signal.UntiedPull;
  }
  return E5Signal.OtherGithub;
}

function graphqlSignal(
  args: readonly string[],
  numbers: ReadonlySet<string>
): E5Signal {
  const text = args.join(" ");
  const number = args
    .map((arg) => graphqlNumber.exec(arg)?.[1] ?? graphqlField.exec(arg)?.[1])
    .find(Boolean);
  if (!(number || graphqlMerge.test(text))) {
    return E5Signal.OtherGithub;
  }
  const kind = graphqlKind(text);
  return number && numbers.has(number) ? tiedKind[kind] : untiedKind[kind];
}

function graphqlKind(text: string): PullKind {
  if (graphqlMerge.test(text)) {
    return PullKind.Merge;
  }
  return graphqlChecks.test(text) ? PullKind.Ci : PullKind.Pull;
}

function objectSignals(
  call: Node,
  { tied, branch }: Context,
  seen: ReadonlySet<E5Signal>
): E5Signal[] {
  const ci = seen.has(E5Signal.BranchCi) || seen.has(E5Signal.UntiedCi);
  const github = [...seen].some((signal) => githubSignals.has(signal));
  const runs = ci
    ? []
    : (call.namedRuns ?? []).map((run) =>
        tied.runs.has(run) ? E5Signal.BranchCi : E5Signal.UntiedCi
      );
  const target = call.target;
  const pull =
    !github && target?.kind === ArtifactKind.PullRequest
      ? [
          tied.pulls.has(artifactKey(target))
            ? E5Signal.BranchPull
            : E5Signal.UntiedPull,
        ]
      : [];
  const commits = (call.namedCommits ?? []).some((commit) =>
    [...tied.shas].some((full) => full.startsWith(commit))
  );
  const named =
    commits || (target?.kind === ArtifactKind.Branch && target.id === branch.id)
      ? [E5Signal.NamesBranch]
      : [];
  return [...runs, ...pull, ...named];
}

function pathSignals(
  paths: readonly string[],
  directories: readonly string[]
): E5Signal[] {
  const within = paths.filter((path) =>
    directories.some((root) => path.startsWith(root + sep))
  );
  const outside = paths.filter(
    (path) =>
      !directories.some((root) => path === root || path.startsWith(root + sep))
  );
  return [
    ...(within.length ? [E5Signal.WorktreeFiles] : []),
    ...(outside.length ? [E5Signal.OutsideFiles] : []),
  ];
}

function segmentPaths({ words, cwd }: ShellSegment): string[] {
  const binary = commandWords(words)[0];
  if (binary === "cd" || binary === "gh") {
    return [];
  }
  const command = commandWords(words);
  const operandsOnly =
    command[0] === "git" && command[1] === "-C" ? command.slice(3) : command;
  return commandPaths(operandsOnly.join(" ")).flatMap((path) => {
    if (isAbsolute(path)) {
      return [path];
    }
    return cwd ? [resolve(cwd, path)] : [];
  });
}

function neutralKind(call: Node, segments: readonly ShellSegment[]): E5Neutral {
  if (call.checkRun) {
    return E5Neutral.Tests;
  }
  const binaries = segments.map(({ words }) => commandWords(words)[0] ?? "");
  if (binaries.includes("git")) {
    return E5Neutral.GitRead;
  }
  return binaries.some((binary) => searchTools.has(binary))
    ? E5Neutral.Search
    : E5Neutral.OtherShell;
}

function gitNamesBranch(words: readonly string[], branch: Artifact): boolean {
  return words
    .slice(1)
    .some(
      (word) =>
        word === branch.id ||
        word.endsWith(`/${branch.id}`) ||
        word.endsWith(`:${branch.id}`)
    );
}

function inside(cwd: string | undefined, { directories }: Context): boolean {
  return Boolean(
    cwd &&
      directories.some((root) => cwd === root || cwd.startsWith(root + sep))
  );
}

function commandWords(words: readonly string[]): readonly string[] {
  let rest = words;
  for (;;) {
    const skip = ghPrefix(rest);
    const [head = "", next = ""] = rest.slice(skip);
    if (shellKeywords.has(head)) {
      rest = rest.slice(skip + 1);
    } else if (head === "timeout" && timeoutValue.test(next)) {
      rest = rest.slice(skip + 2);
    } else {
      return rest.slice(skip);
    }
  }
}

function operands(words: readonly string[]): string[] {
  const found: string[] = [];
  let skip = false;
  for (const word of words) {
    if (skip) {
      skip = false;
    } else if (word.startsWith("-")) {
      skip = valueFlags.has(word);
    } else {
      found.push(word);
    }
  }
  return found;
}

function flagValue(
  words: readonly string[],
  names: readonly string[]
): string | undefined {
  for (const [index, word] of words.entries()) {
    const [flag, value] = word.split("=", 2);
    if (flag && names.includes(flag)) {
      return value ?? words[index + 1];
    }
  }
}

const PullKind = { Ci: "ci", Pull: "pull", Merge: "merge" } as const;
type PullKind = (typeof PullKind)[keyof typeof PullKind];
const tiedKind: Record<PullKind, E5Signal> = {
  [PullKind.Ci]: E5Signal.BranchCi,
  [PullKind.Pull]: E5Signal.BranchPull,
  [PullKind.Merge]: E5Signal.BranchMerge,
};
const untiedKind: Record<PullKind, E5Signal> = {
  [PullKind.Ci]: E5Signal.UntiedCi,
  [PullKind.Pull]: E5Signal.UntiedPull,
  [PullKind.Merge]: E5Signal.UntiedMerge,
};
const githubSignals: ReadonlySet<E5Signal> = new Set([
  ...Object.values(tiedKind),
  ...Object.values(untiedKind),
  E5Signal.OtherGithub,
]);
const statusCheckRollup = "statusCheckRollup";
const branchFlags = ["-b", "--branch"];
const headFlags = ["-H", "--head"];
const jsonFlags = ["--json"];
const valueFlags = new Set([
  "-R",
  "--repo",
  "--json",
  "-q",
  "--jq",
  "-t",
  "--template",
  "-b",
  "--branch",
  "-H",
  "--head",
  "-B",
  "--base",
  "-w",
  "--workflow",
  "-u",
  "--user",
  "-L",
  "--limit",
  "-c",
  "--commit",
  "-s",
  "--status",
  "-e",
  "--event",
  "--body",
  "--body-file",
  "--title",
  "-F",
  "-f",
  "--field",
  "--raw-field",
  "-X",
  "--method",
  "--interval",
  "-i",
  "-S",
  "--search",
  "-A",
  "--author",
  "-l",
  "--label",
]);
const shellKeywords = new Set([
  "while",
  "until",
  "do",
  "if",
  "then",
  "elif",
  "else",
  "!",
  "time",
  "command",
  "nohup",
]);
const timeoutValue = /^\d+(?:\.\d+)?[smhd]?$/;
const searchTools = new Set(["rg", "grep", "find", "fd", "ls", "tree"]);
const pullNumber = /^#?([1-9]\d{0,9})$/;
const apiRun = /\/actions\/runs\/(\d{1,20})\b/;
const apiCommitChecks =
  /\/(?:commits\/([0-9a-f]{7,40})\/(?:status|statuses|check-runs|check-suites)|statuses\/([0-9a-f]{7,40}))\b/i;
const apiCi = /\/actions\/|\/check-runs\b|\/check-suites\b/;
const apiMerge = /\/pulls\/([1-9]\d{0,9})\/merge\b/;
const apiPull = /\/(?:pulls|issues)\/([1-9]\d{0,9})(?:\/|$|\?)/;
const graphqlNumber = /pullRequest\(\s*number:\s*([1-9]\d{0,9})\b/;
const graphqlField = /^(?:number|pr|prNumber|pull)=([1-9]\d{0,9})$/;
const graphqlChecks = /statusCheckRollup|checkSuites|checkRuns|\bcontexts\b/;
const graphqlMerge =
  /enqueuePullRequest|enablePullRequestAutoMerge|mergePullRequest/;
