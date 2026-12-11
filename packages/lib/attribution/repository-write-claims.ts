import { ToolResultState } from "@repo/api/src/types/operation-claims";
import { extractDiffFilePaths } from "../harness/codex/codex-diff-stats";
import { isShellCommandToolUse, shellCommand } from "../harness/parser-utils";
import type { IndexedToolUse } from "../harness/session-tool-uses";
import { isPersistedToolResult } from "../harness/tool-result-facts";
import type { NormalizedToolUse } from "../harness/types";
import { resultStateOf } from "./claim-result-state";

export const GitWriteAction = {
  Commit: "commit",
  Push: "push",
  PullRequestCreate: "prCreate",
} as const;
export type GitWriteAction =
  (typeof GitWriteAction)[keyof typeof GitWriteAction];

export const RepositoryActivityKind = {
  FileWrite: "fileWrite",
  GitWrite: "gitWrite",
} as const;
export type RepositoryActivityKind =
  (typeof RepositoryActivityKind)[keyof typeof RepositoryActivityKind];

export type RepositoryActivity = {
  key: string;
  kind: RepositoryActivityKind;
  resultState: ToolResultState;
  requestKey?: string;
  invokedAt?: string;
  paths?: string[];
  gitAction?: GitWriteAction;
  branch?: string;
  changedPaths?: string[];
  filesChanged?: number;
  resultPersisted?: true;
};

export type GitWriteInput = {
  toolIndex: number;
  branch: string;
  action: Exclude<GitWriteAction, typeof GitWriteAction.Commit>;
};

const FILE_PATH_TOOLS: ReadonlyMap<string, string> = new Map([
  ["Write", "file_path"],
  ["Edit", "file_path"],
  ["MultiEdit", "file_path"],
  ["NotebookEdit", "notebook_path"],
]);
const PATCH_TOOLS: ReadonlySet<string> = new Set(["apply_patch"]);

const CREATE_DELETE_MODE_RE = /^\s*(?:create|delete) mode \d+ (.+)$/;
const STAT_LINE_RE = /^\s*(.+?)\s+\|\s+(?:\d+|Bin\b)/;
const FILES_CHANGED_RE = /(\d+) files? changed/;
const RENAME_RE = /^\s*rename (.+) \(\d+%\)$/;
const COMMIT_SUMMARY_BRANCH_RE = /^\[([^\s\]]+)\s+[0-9a-f]{7,40}\]/m;
const SWITCHED_TO_BRANCH_RE = /Switched to (?:a new )?branch '([^']+)'/;
const BRANCH_NAME_RE = /^[\w./-]+$/;
const COMMAND_SEPARATOR_RE = /&&|\|\||;|\||\n/;
const TOKEN_RE = /'[^']*'|"[^"]*"|\S+/g;
const QUOTE_RE = /^['"]|['"]$/g;
const GIT_GLOBAL_OPTIONS_WITH_VALUE: ReadonlySet<string> = new Set([
  "-c",
  "-C",
]);
const CHECKOUT_NEW_FLAGS: ReadonlySet<string> = new Set(["-b", "-B"]);
const SWITCH_NEW_FLAGS: ReadonlySet<string> = new Set(["-c", "-C"]);

export function repositoryActivity(
  harness: string,
  calls: readonly IndexedToolUse[],
  gitWrites: readonly GitWriteInput[]
): RepositoryActivity[] {
  const claims: RepositoryActivity[] = [];
  const tracker = createBranchTracker();
  for (const call of calls) {
    const paths = fileWritePaths(call.tu);
    if (paths.length > 0) {
      claims.push({
        ...callFields(harness, "write", call),
        kind: RepositoryActivityKind.FileWrite,
        paths,
      });
    }
    claims.push(...commitClaims(harness, call, tracker));
  }
  const byIndex = new Map(calls.map((call) => [call.toolIndex, call]));
  const seen = new Set<string>();
  for (const write of gitWrites) {
    const call = byIndex.get(write.toolIndex);
    const kind = `git:${write.action}:${write.branch}`;
    const seenKey = `${write.toolIndex}\u0000${kind}`;
    if (!call || seen.has(seenKey)) {
      continue;
    }
    seen.add(seenKey);
    claims.push({
      ...callFields(harness, kind, call),
      kind: RepositoryActivityKind.GitWrite,
      gitAction: write.action,
      branch: write.branch,
    });
  }
  return claims;
}

function commitClaims(
  harness: string,
  call: IndexedToolUse,
  tracker: BranchTracker
): RepositoryActivity[] {
  if (!isShellCommandToolUse(call.tu)) {
    return [];
  }
  const succeeded = callReturned(call.tu);
  const output = outputText(call.tu.output);
  let branch = tracker.current;
  let committed = false;
  let readsBranch = false;
  for (const segment of commandSegments(shellCommand(call.tu))) {
    const git = gitInvocation(segment);
    if (!git) {
      continue;
    }
    committed ||= git.subcommand === "commit";
    readsBranch ||= reportsBranch(git);
    branch = switchedBranch(git) ?? branch;
  }
  const reported = readsBranch ? reportedBranch(output) : undefined;
  if (succeeded) {
    tracker.current = reported ?? branch;
  }
  const commitBranch = COMMIT_SUMMARY_BRANCH_RE.exec(output)?.[1] ?? branch;
  if (!(committed && commitBranch)) {
    return [];
  }
  const listing = commitListing(call.tu.output);
  const kind = `git:${GitWriteAction.Commit}:${commitBranch}`;
  return [
    {
      ...callFields(harness, kind, call),
      kind: RepositoryActivityKind.GitWrite,
      gitAction: GitWriteAction.Commit,
      branch: commitBranch,
      ...(listing.changedPaths.length > 0
        ? { changedPaths: listing.changedPaths }
        : {}),
      ...(listing.filesChanged === undefined
        ? {}
        : { filesChanged: listing.filesChanged }),
    },
  ];
}

type BranchTracker = { current: string | undefined };

function createBranchTracker(): BranchTracker {
  return { current: undefined };
}

type GitInvocation = { subcommand: string; args: string[] };

function gitInvocation(tokens: readonly string[]): GitInvocation | null {
  const [program, ...rest] = tokens;
  if (!(program === "git" || program?.endsWith("/git"))) {
    return null;
  }
  let i = 0;
  while (i < rest.length) {
    const token = rest[i] ?? "";
    if (GIT_GLOBAL_OPTIONS_WITH_VALUE.has(token)) {
      i += 2;
    } else if (token.startsWith("-")) {
      i += 1;
    } else {
      return { subcommand: token, args: rest.slice(i + 1) };
    }
  }
  return null;
}

function switchedBranch(git: GitInvocation): string | undefined {
  if (git.subcommand !== "checkout" && git.subcommand !== "switch") {
    return;
  }
  const flags =
    git.subcommand === "checkout" ? CHECKOUT_NEW_FLAGS : SWITCH_NEW_FLAGS;
  const flagAt = git.args.findIndex((arg) => flags.has(arg));
  if (flagAt >= 0) {
    return git.args[flagAt + 1];
  }
  if (git.subcommand === "switch") {
    return git.args.find((arg) => !arg.startsWith("-"));
  }
  return;
}

function reportsBranch(git: GitInvocation): boolean {
  return (
    git.subcommand === "checkout" ||
    git.subcommand === "switch" ||
    (git.subcommand === "branch" && git.args.includes("--show-current")) ||
    (git.subcommand === "rev-parse" && git.args.includes("--abbrev-ref"))
  );
}

function reportedBranch(output: string): string | undefined {
  const switched = SWITCHED_TO_BRANCH_RE.exec(output)?.[1];
  if (switched) {
    return switched;
  }
  const lines = output
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const [only] = lines;
  return lines.length === 1 && only && BRANCH_NAME_RE.test(only)
    ? only
    : undefined;
}

function commandSegments(command: string): string[][] {
  return command
    .split(COMMAND_SEPARATOR_RE)
    .map((segment) =>
      (segment.match(TOKEN_RE) ?? []).map((token) =>
        token.replace(QUOTE_RE, "")
      )
    )
    .filter((tokens) => tokens.length > 0);
}

export function fileWritePaths(tu: NormalizedToolUse): string[] {
  const input =
    tu.input && typeof tu.input === "object"
      ? (tu.input as Record<string, unknown>)
      : {};
  const key = FILE_PATH_TOOLS.get(tu.name);
  if (key) {
    const path = input[key];
    return typeof path === "string" && path.length > 0 ? [path] : [];
  }
  if (PATCH_TOOLS.has(tu.name)) {
    const patch =
      typeof tu.input === "string"
        ? tu.input
        : [input.input, input.patch].find((v) => typeof v === "string");
    return typeof patch === "string"
      ? [...new Set(extractDiffFilePaths(patch))]
      : [];
  }
  return [];
}

export function commitListing(output: unknown): {
  changedPaths: string[];
  filesChanged?: number;
} {
  const text = outputText(output);
  const paths = new Set<string>();
  let filesChanged: number | undefined;
  for (const line of text.split("\n")) {
    const counted = FILES_CHANGED_RE.exec(line);
    if (counted?.[1]) {
      filesChanged = Number(counted[1]);
    }
    const listed =
      CREATE_DELETE_MODE_RE.exec(line)?.[1] ??
      RENAME_RE.exec(line)?.[1] ??
      STAT_LINE_RE.exec(line)?.[1];
    if (listed) {
      paths.add(listed.trim());
    }
  }
  return {
    changedPaths: [...paths],
    ...(filesChanged === undefined ? {} : { filesChanged }),
  };
}

function outputText(output: unknown): string {
  if (typeof output === "string") {
    return output;
  }
  if (Array.isArray(output)) {
    return output.map(outputText).join("\n");
  }
  if (output && typeof output === "object") {
    return Object.values(output as Record<string, unknown>)
      .map(outputText)
      .join("\n");
  }
  return "";
}

function callFields(
  harness: string,
  kind: string,
  call: IndexedToolUse
): Omit<RepositoryActivity, "kind"> {
  const callId = call.tu.providerToolUseId ?? call.tu.id;
  return {
    key: callId
      ? `${harness}:${kind}:${callId}`
      : `${harness}:${kind}:ordinal:${call.toolIndex}`,
    resultState: activityResultState(call.tu),
    ...(isPersistedSuccess(call.tu) ? { resultPersisted: true as const } : {}),
    ...(call.tu.requestKey ? { requestKey: call.tu.requestKey } : {}),
    ...(call.tu.timestamp ? { invokedAt: call.tu.timestamp } : {}),
  };
}

function activityResultState(tu: NormalizedToolUse): ToolResultState {
  return tu.isError === true ? ToolResultState.Error : resultStateOf(tu);
}

function isPersistedSuccess(tu: NormalizedToolUse): boolean {
  return (
    activityResultState(tu) === ToolResultState.SourceTruncated &&
    isPersistedToolResult(outputText(tu.output))
  );
}

function callReturned(tu: NormalizedToolUse): boolean {
  return (
    resultStateOf(tu) === ToolResultState.Present || isPersistedSuccess(tu)
  );
}
