import { directoryHandles } from "./directory-join.ts";
import { printedCommit } from "./git-effects.ts";
import type { Node } from "./graph-model.ts";
import { implementationHandles } from "./implementation-first.ts";
import { receiptFeatures } from "./ledger-scope.ts";
import { namedBranchValue } from "./segment-prompts.ts";
import { wrapperSourceLimit } from "./segment-wrapper-native.ts";
import {
  analyzeWrapper,
  literalShellWrapper,
} from "./segment-wrapper-parser.ts";
import { executableCommand } from "./tool-evidence.ts";
import { str } from "./transcript-fields.ts";

type Handles = Pick<
  Node,
  | "waitCell"
  | "pollSession"
  | "commitCheck"
  | "commitCall"
  | "namedRuns"
  | "namedCommits"
  | "commandPaths"
  | "checkRun"
  | "editedPaths"
  | "e5Command"
  | "chainDirectory"
  | "worktreeRoot"
>;
type Started = Pick<
  Node,
  "cellId" | "shellSession" | "printedBranch" | "printedRuns" | "printedShas"
>;

export function callHandles(
  name: string | undefined,
  args: Record<string, unknown>,
  cwd?: string
): Handles {
  if (name === "wait") {
    const cell = str(args.cell_id);
    return cell ? { waitCell: cell } : {};
  }
  const source = name === "exec" ? str(args.raw) : undefined;
  const shell =
    source && shellCall.test(source) ? literalShellWrapper(source) : undefined;
  const session =
    shell?.name === "write_stdin" ? shell.args.session_id : undefined;
  const command =
    shell?.name === "exec_command"
      ? str(shell.args.cmd)
      : str(args.command ?? args.cmd);
  const runs = command ? unique(command, namedRun) : [];
  const commits =
    command && gitCall.test(command) ? unique(command, commitIds) : [];
  const paths = command ? commandPaths(command) : [];
  return {
    ...(paths.length && { commandPaths: paths }),
    ...(runs.length && { namedRuns: runs }),
    ...(commits.length && { namedCommits: commits }),
    ...(typeof session === "number" && { pollSession: session }),
    ...(command && commitCheckCommand(command) && { commitCheck: true }),
    ...(command && commitCommand(command) && { commitCall: true }),
    ...implementationHandles(command, args),
    ...(receiptFeatures.e5Signal && e5Command(source, command, args)),
    ...directoryFields(source, args, cwd),
  };
}

function commitCommand(command: string): boolean {
  const commit = receiptFeatures.gitConfigCommit ? configCommit : gitCommit;
  return commit.test(command) && !dryRun.test(command);
}

function directoryFields(
  source: string | undefined,
  args: Record<string, unknown>,
  cwd: string | undefined
): Pick<Node, "chainDirectory" | "worktreeRoot"> {
  if (source) {
    return {};
  }
  return directoryHandles(args, cwd, {
    chain: receiptFeatures.cdJoin,
    worktree: receiptFeatures.depthJoin,
  });
}

function e5Command(
  source: string | undefined,
  command: string | undefined,
  args: Record<string, unknown>
): Pick<Node, "e5Command"> {
  const dispatched =
    source && source.length <= wrapperSourceLimit
      ? analyzeWrapper(source)
          .calls.filter(({ name }) => name === "exec_command")
          .flatMap(({ args: shell }) => str(shell.cmd) ?? [])
          .join("\n")
      : undefined;
  const text =
    dispatched ||
    command ||
    (source ? undefined : executableCommand(args.command ?? args.cmd));
  return text ? { e5Command: text.slice(0, e5CommandLimit) } : {};
}

export function commitCheckCommand(command: string): boolean {
  const segments = command
    .split(commandBreak)
    .map((part) => part.trim())
    .filter(Boolean);
  return (
    segments.length > 0 &&
    segments.every((part) => gitRead.test(part)) &&
    segments.some((part) => commitId.test(part))
  );
}

export function resultHandles(text: string, failed?: boolean): Started {
  const head = text.slice(0, 4000);
  const printed = failed ? undefined : printedCommit(head);
  const branch = printed ? namedBranchValue(printed.branch) : undefined;
  const cell = runningCell.exec(head)?.[1];
  const session = liveSession.exec(head);
  const id = session
    ? Number(session[1] ?? session[2] ?? session[3])
    : undefined;
  const runs = failed ? [] : unique(head, printedRun);
  const shas = failed ? [] : unique(head, fullSha);
  return {
    ...(runs.length && { printedRuns: runs }),
    ...(shas.length && { printedShas: shas }),
    ...(cell && { cellId: cell }),
    ...(id && Number.isSafeInteger(id) && { shellSession: id }),
    ...(branch && { printedBranch: branch }),
  };
}

const e5CommandLimit = 4000;
const runningCell = /Script running with cell ID ([a-z0-9-]{1,64})/i;
const liveSession =
  /"session_id"\s*:\s*([1-9]\d{0,15})|SESSION_ID=([1-9]\d{0,15})|\bsession=([1-9]\d{0,15})/;
const shellCall = /write_stdin|exec_command/;
const commandBreak = /\n|;|&&|\|\|/;
const gitRead =
  /^git\s+(?:-C\s+\S+\s+)?(?:show|log|cat-file|rev-parse|merge-base|describe|branch\s+--contains)\b[^|>]*$/;
const commitId = /\b[0-9a-f]{7,40}\b/i;
const gitCommit = /\bgit\s+(?:-C\s+\S+\s+)?commit\b/;
const configCommit = /\bgit\s+(?:-(?:C\s+\S+|c\s+[^\s=]+=\S*)\s+)*commit\b/;
const dryRun = /\s--dry-run\b/;
const gitCall = /\bgit\s/;
const heredoc = /<<-?\s*['"]?\w+['"]?/;
const redirect = /\d?>>?\s*\S+/g;
const wordBreak = /[\s;&|()]+/;
const quotes = /^['"]+|['"]+$/g;
const pathWord = /^(?:\/[\w.@+-]+(?:\/[\w.@*+-]*)*|[\w.@+-]+\/[\w.@*+/-]+)$/;
const namedRun =
  /\bgh\s+run\s+(?:view|watch|rerun|download)\s+(\d{1,20})\b|\/actions\/runs\/(\d{1,20})\b/g;
const printedRun = /\/actions\/runs\/(\d{1,20})\b/g;
const fullSha = /\b([0-9a-f]{40})\b/gi;
const commitIds = /\b((?=[0-9]{0,39}[a-f])[0-9a-f]{7,40})\b/gi;

export function commandPaths(command: string): string[] {
  const body = command.split(heredoc)[0] ?? "";
  const words = body.replace(redirect, " ").split(wordBreak);
  return [
    ...new Set(
      words
        .map((word) => word.replace(quotes, ""))
        .filter(
          (word) =>
            pathWord.test(word) &&
            !word.startsWith("/dev/") &&
            !word.includes("://") &&
            !word.includes("$")
        )
    ),
  ];
}

function unique(text: string, pattern: RegExp): string[] {
  return [
    ...new Set(
      [...text.matchAll(pattern)].flatMap((match) =>
        match
          .slice(1)
          .filter((value): value is string => Boolean(value))
          .map((value) => value.toLowerCase())
      )
    ),
  ];
}
