import { isAbsolute } from "node:path";
import { stablePath } from "./evidence-terms.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import { queuedMergeDetail } from "./merge-receipts.ts";
import { inlineCommentDetail, inlineCommentTarget } from "./pull-comment.ts";
import { githubRepository, pullCreateWords } from "./pull-identity.ts";
import { SegmentKind as Kind, unique } from "./segment-events.ts";
import { exactPullUrl, namedBranchValue, pullKey } from "./segment-prompts.ts";

type ShellAction = {
  kind: Kind | typeof RemoteRead;
  cwd?: string;
  target?: string;
  lookup?: string;
  detail?: string;
};

export function capturedPath(value?: string, cwd?: string): string | undefined {
  if (value && !dynamicPath.test(value) && (cwd || isAbsolute(value))) {
    return stablePath(value, cwd);
  }
}

export function shellAction(
  words: readonly string[],
  context: string | undefined,
  repos: ReadonlyMap<string, string>
): ShellAction | undefined {
  let cwd = context;
  let offset = 0;
  let scope: string | undefined;
  while (assignment.test(words[offset] ?? "")) {
    const item = words[offset++];
    if (item?.startsWith("GH_REPO=")) {
      scope = repositoryName(item.slice(8));
    }
  }
  offset += Number(words[offset] === "command");
  let tokens: readonly string[] = words.slice(offset);
  if (tokens[0] === "git" && tokens[1] === "-C" && tokens.length >= 4) {
    cwd = capturedPath(tokens[2], cwd);
    tokens = ["git", ...tokens.slice(3)];
  }
  tokens = pullCreateWords(tokens) ?? tokens;
  const [binary, subcommand, operation] = tokens;
  if (binary === "gh") {
    return githubCommand(tokens, cwd, scope, repos);
  }
  if (binary === "git") {
    return gitCommand(tokens, cwd);
  }
  if (
    binary &&
    templateReaders.has(binary) &&
    [subcommand, operation, ...tokens.slice(3)].some(
      (token) => token && templateName.test(token)
    )
  ) {
    return { kind: Kind.DraftStart, cwd };
  }
}

function githubCommand(
  tokens: readonly string[],
  cwd: string | undefined,
  scope: string | undefined,
  repos: ReadonlyMap<string, string>
): ShellAction | undefined {
  const [, subject, verb, ...args] = tokens;
  const comment =
    subject === "api" ? inlineCommentTarget(tokens.slice(2)) : undefined;
  if (comment) {
    return {
      kind: Kind.PullMutate,
      cwd,
      target: comment,
      detail: inlineCommentDetail,
    };
  }
  if (subject === "api" && verb && !args.some((arg) => apiMutation.test(arg))) {
    const match = apiPull.exec(verb);
    if (match) {
      return {
        kind: Kind.PullRead,
        cwd,
        target: pullKey(match),
        lookup: match[2],
      };
    }
  }
  if (subject !== "pr" || !verb || args.includes("--dry-run")) {
    return;
  }
  const operand = pullOperand(args, scope);
  if (!operand) {
    return;
  }
  const { repo, number } = operand;
  if (verb === "create") {
    return { kind: Kind.PullCreate, cwd, lookup: repo };
  }
  const kind = pullVerbs.get(verb);
  const qualifier = repo ?? (cwd ? repos.get(cwd) : undefined);
  if (kind) {
    return {
      kind,
      cwd,
      lookup: number,
      target: qualifier && number ? `${qualifier}#${number}` : undefined,
      detail: pullDetail(verb),
    };
  }
}

function pullOperand(
  args: readonly string[],
  explicit?: string
): { repo?: string; number?: string } | undefined {
  const selectors = new Set<string>();
  if (explicit) {
    selectors.add(explicit);
  }
  let operand: string | undefined;
  const words = args.values();
  for (const word of words) {
    const flag = selector.exec(word);
    if (flag) {
      const value = repositoryName(flag[1] ?? words.next().value);
      if (!value) {
        return;
      }
      selectors.add(value);
    } else {
      operand ??= word;
    }
  }
  if (selectors.size > 1) {
    return;
  }
  const repo = unique(selectors);
  const match = exactPullUrl.exec(operand ?? "");
  if (match?.[1]) {
    const actual = match[1].toLowerCase();
    return repo && repo !== actual
      ? undefined
      : { repo: actual, number: match[2] };
  }
  const n = operand && decimal.test(operand) ? Number(operand) : 0;
  return { repo, number: n > 0 && n < 1_000_000_000 ? String(n) : undefined };
}

function gitCommand(
  tokens: readonly string[],
  cwd?: string
): ShellAction | undefined {
  const [, verb, option] = tokens;
  if (verb === "branch" && option === "--show-current" && tokens.length === 3) {
    return { kind: Kind.BranchRead, cwd };
  }
  if (verb === "remote" && (option === "-v" || option === "get-url")) {
    return { kind: RemoteRead, cwd };
  }
  if (
    (verb === "switch" || verb === "checkout") &&
    (tokens.length === 3 ||
      (tokens.length === 4 && switchOption.test(option ?? "")))
  ) {
    const target = namedBranchValue(tokens.at(-1));
    if (target) {
      return { kind: Kind.BranchSwitch, target, cwd };
    }
  }
}

export function repositoryName(value?: string): string | undefined {
  if (value && simpleRepo.test(value)) {
    return value.toLowerCase().replace(dotGit, "");
  }
  return githubRepository(value);
}

export const RemoteRead = "repo_read";

const pullVerbs = new Map<string, Kind>([
  ["view", Kind.PullRead],
  ["diff", Kind.PullRead],
  ["checks", Kind.PullRead],
  ["api", Kind.PullRead],
  ["merge", Kind.PullMutate],
  ["review", Kind.PullMutate],
  ["comment", Kind.PullMutate],
  ["edit", Kind.PullMutate],
  ["ready", Kind.PullMutate],
  ["reopen", Kind.PullMutate],
  ["close", Kind.PullMutate],
  ["checkout", Kind.PullCheckout],
]);

const templateReaders = new Set(["sed", "cat", "head"]);

const simpleRepo = /^[\w.-]+\/[\w.-]+$/;

const dotGit = /\.git$/;

const templateName = /\b(?:plan|planning)[_-]template\.md\b/i;

const switchOption = /^-[bBcC]$/;

const apiMutation =
  /^(?:-X|--method|-f|-F|--field|--raw-field|--input)(?:=|$)|^-[fF].+/;

const apiPull =
  /^\/?repos\/([\w.-]+\/[\w.-]+)\/pulls\/([1-9]\d*)(?:\/(?:reviews|comments|files))?(?:\?.*)?$/;

const assignment = /^[A-Za-z_]\w*=/;

const selector = /^(?:-R|--repo)(?:=(.*))?$/;

const decimal = /^\d+$/;

const dynamicPath = /[`$*{}\n\0]/;

const reviewVerbs = new Set(["diff", "checks"]);

function pullDetail(verb: string): string | undefined {
  if (reviewVerbs.has(verb)) {
    return "review";
  }
  return verb === "merge" && receiptFeatures.mergeWrites
    ? queuedMergeDetail
    : undefined;
}
