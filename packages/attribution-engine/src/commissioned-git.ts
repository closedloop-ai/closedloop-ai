import { printedCommit } from "./git-effects.ts";
import {
  SegmentKind as Kind,
  type SegmentEvent,
  unique,
} from "./segment-events.ts";
import { namedBranchValue } from "./segment-prompts.ts";
import { capturedPath } from "./segment-shell.ts";
import type { ShellSegment } from "./shell-segments.ts";
import { object, str } from "./transcript-fields.ts";

type Binding = { branch: string; cwd: string };
type Probe = { id: string; call: number; kind: ProbeKind };
type QuietReceipt = { probe: Probe; sha: string; line: number };
const ProbeKind = { Head: "head", Commit: "commit", Quiet: "quiet" } as const;
type ProbeKind = (typeof ProbeKind)[keyof typeof ProbeKind];

export function commissionedBranch(
  text: string,
  cwd?: string
): Binding | undefined {
  const matches = [...text.slice(0, 24_000).matchAll(worktreeBinding)];
  const identities = new Map<string, Binding>();
  for (const match of matches.length
    ? matches
    : text.slice(0, 900).matchAll(branchBinding)) {
    const branch = namedBranchValue(match.groups?.branch);
    const directory = capturedPath(match.groups?.cwd ?? cwd);
    if (branch && directory) {
      identities.set(JSON.stringify([directory, branch]), {
        branch,
        cwd: directory,
      });
    }
  }
  return unique(identities.values());
}

export class CommissionedGit {
  private assignment?: Binding & { line: number };
  private pending?: Probe;
  private head?: string;
  private quiet?: QuietReceipt;
  private readonly probed = new Set<string>();
  private readonly emit: (event: SegmentEvent) => void;

  constructor(emit: (event: SegmentEvent) => void) {
    this.emit = emit;
  }

  assign(line: number, binding?: Binding): void {
    this.assignment = binding && { ...binding, line };
    this.pending = undefined;
    this.head = undefined;
    this.quiet = undefined;
  }

  call(id: string, line: number, segments: readonly ShellSegment[]): void {
    const assignment = this.assignment;
    if (!assignment) {
      return;
    }
    const commands = segments.map((segment) => gitIn(segment, assignment.cwd));
    if (!commands.some(Boolean)) {
      return;
    }
    if (this.pending || this.probed.has(id)) {
      this.pending = undefined;
      this.head = undefined;
      return;
    }
    const kind = classifyProbe(commands, segments);
    if (kind) {
      this.pending = { id, call: line, kind };
      this.probed.add(id);
    } else if (commands.some((args) => args && !keepsHead(args))) {
      this.head = undefined;
    }
  }

  awaits(id: string): boolean {
    return this.pending?.id === id;
  }

  result(
    id: string,
    line: number,
    text: string,
    auxiliary: unknown,
    failed: boolean
  ): void {
    const probe = this.pending;
    const assignment = this.assignment;
    if (!(probe?.id === id && assignment)) {
      return;
    }
    this.pending = undefined;
    const data = object(auxiliary);
    const stdout = str(data.stdout)?.trim();
    const stderr = str(data.stderr) ?? "";
    if (
      failed ||
      (stdout && text !== stdout) ||
      gitFailure.test(text) ||
      gitFailure.test(stderr)
    ) {
      this.head = undefined;
      return;
    }
    if (probe.kind === ProbeKind.Commit) {
      const receipt = printedCommit(text);
      if (
        receipt &&
        receipt.branch === assignment.branch &&
        !(this.head && sameCommit(receipt.sha, this.head))
      ) {
        this.emitReceipt(assignment, probe, receipt.sha, line, line);
      }
      this.head = undefined;
      return;
    }
    const sha = unique(
      Array.from(text.matchAll(oneLineHead), (match) => match[1]?.toLowerCase())
    );
    if (
      probe.kind === ProbeKind.Quiet &&
      sha &&
      this.head &&
      !sameCommit(sha, this.head)
    ) {
      this.quiet ??= { probe, sha, line };
    }
    this.head = sha;
  }

  handback(text: string, line: number): void {
    const assignment = this.assignment;
    const quiet = this.quiet;
    if (!(assignment && quiet)) {
      return;
    }
    const reportedBranch = unique(
      Array.from(text.matchAll(reportBranch), (match) => match[1])
    );
    if (
      reportedBranch === assignment.branch &&
      Array.from(text.matchAll(reportedSha)).some((match) =>
        sameCommit(match[0], quiet.sha)
      )
    ) {
      this.emitReceipt(assignment, quiet.probe, quiet.sha, quiet.line, line);
      this.quiet = undefined;
    }
  }

  private emitReceipt(
    assignment: Binding & { line: number },
    probe: Probe,
    sha: string,
    receipt: number,
    proof: number
  ): void {
    this.emit({
      kind: Kind.BranchCommit,
      line: proof,
      call: probe.call,
      callId: probe.id,
      callTurn: assignment.line,
      cwd: assignment.cwd,
      targets: [assignment.branch],
      commit: { sha, receipt },
    });
  }
}

function gitIn(
  segment: ShellSegment,
  worktree: string
): readonly string[] | undefined {
  const { words, cwd, before } = segment;
  if (words[0] !== "git" || before?.endsWith("$(")) {
    return;
  }
  const explicit = words[1] === "-C";
  const directory = explicit ? capturedPath(words[2], cwd) : cwd;
  if (directory === worktree) {
    return words.slice(explicit ? 3 : 1);
  }
}

function keepsHead(args: readonly string[]): boolean {
  return (
    readOrStage.has(args[0] ?? "") ||
    (args[0] === "branch" && args[1] === "--show-current") ||
    (args[0] === "stash" && (args[1] === "list" || args[1] === "show"))
  );
}

function classifyProbe(
  commands: readonly (readonly string[] | undefined)[],
  segments: readonly ShellSegment[]
): ProbeKind | undefined {
  const last = commands.at(-1);
  const index = commands.findIndex((args) => args?.[0] === "commit");
  if (index < 0) {
    if (
      last?.join(" ") === "log -1 --oneline" &&
      sequential.has(segments.at(-1)?.before)
    ) {
      return ProbeKind.Head;
    }
    return;
  }
  const commit = commands[index];
  if (!commit || commit.some((arg) => nonWriting.test(arg))) {
    return;
  }
  if (
    index === commands.length - 1 &&
    !segments[index]?.before?.includes("|") &&
    commands.slice(0, index).every((args) => !args || keepsHead(args))
  ) {
    return ProbeKind.Commit;
  }
  if (
    last?.join(" ") === "log -1 --oneline" &&
    commands.every((args, i) => i === index || !args || keepsHead(args)) &&
    segments
      .slice(index + 1, -1)
      .every(({ words, before }) => before === "|" && words[0] === "tail")
  ) {
    return ProbeKind.Quiet;
  }
}

function sameCommit(a: string, b: string): boolean {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  return left.startsWith(right) || right.startsWith(left);
}

const worktreeBinding =
  /\b(?:work(?:\s+only)?\s+in|worktree\s*:)\s+`?(?<cwd>\/[^\s`"'()]+)`?\s+\(branch\s+`?(?<branch>[\w./+-]+)`?\)/gi;
const branchBinding =
  /^\s*(?:work(?:\s+only)?\s+on\s+branch\s+|branch\s*:\s*)`?(?<branch>[\w./+-]+?)`?(?:[.!]?[ \t]*$)/gim;
const oneLineHead = /^([\da-f]{7,64})[ \t]+\S/gim;
const reportBranch =
  /\bcommits?\s+on\s+`?([\w./+-]+?)(?=`|\s|[.,:](?:\s|$)|$)/gi;
const reportedSha = /(?<![\da-f])[\da-f]{7,64}(?![\da-f])/gi;
const gitFailure =
  /^(?:fatal:|error:|nothing (?:added|to commit)\b|(?:[^:\r\n]+:[ \t]+(?:line \d+:[ \t]+)?)?cd:)/im;
const nonWriting = /^--(?:dry-run|no-op)(?:=|$)/;
const readOrStage = new Set([
  "add",
  "check-ignore",
  "diff",
  "log",
  "rev-parse",
  "show",
  "status",
]);
const sequential = new Set([undefined, ";", "\n", "&&"]);
