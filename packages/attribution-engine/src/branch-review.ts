import { posix } from "node:path";
import { unique } from "./segment-events.ts";
import { namedBranchValue } from "./segment-prompts.ts";
import { type ShellSegment, shellDirectory } from "./shell-segments.ts";

type Branch = { branch: string; origin: number };
type Observed<T> = { source: T; settled: boolean };
type Checkout = { kind: "checkout"; path: string; source: Branch };
type Pin = { kind: "pin"; path: string; source: Branch; detached: boolean };
type Read = { kind: "read"; path: string; listing: boolean; source: Branch };
export type ReviewAction = Checkout | Pin | Read;

export class BranchReviews {
  private readonly branches = new Map<string, Observed<Branch>>();
  private readonly packets = new Map<string, Observed<Branch>>();

  clear(): void {
    this.branches.clear();
    this.packets.clear();
  }

  classify(
    segments: readonly ShellSegment[],
    line: number
  ): ReviewAction | undefined {
    const checkouts = segments.flatMap((segment) => {
      const checkout = this.trackCheckout(segment, line);
      return checkout ? [checkout] : [];
    });
    const diffs = reviewDiffs(segments);
    if (diffs.length) {
      for (const { path } of diffs) {
        this.packets.delete(path);
      }
      const diff = unique(diffs);
      const checkout = diff && this.branches.get(diff.cwd);
      if (diff && checkout?.settled && !checkouts.length) {
        const source = { ...checkout.source };
        this.packets.set(diff.path, { source, settled: false });
        return {
          kind: "pin",
          path: diff.path,
          source,
          detached: diff.detached,
        };
      }
      return;
    }
    if (checkouts.length) {
      return unique(checkouts);
    }
    const read = reviewRead(segments);
    const packet = read && this.packets.get(read.path);
    if (read && packet?.settled) {
      return { kind: "read", ...read, source: packet.source };
    }
  }

  settle(action: ReviewAction, body: string): Branch | undefined {
    if (gitError.test(body)) {
      return;
    }
    const { path, source } = action;
    if (action.kind === "checkout") {
      const seen = this.branches.get(path);
      if (seen?.source === source && confirmsWorktree(body, source.branch)) {
        seen.settled = true;
      }
    } else if (action.kind === "pin") {
      const packet = this.packets.get(path);
      if (packet?.source === source && confirmsPacket(body, action)) {
        packet.settled = true;
      }
    } else if (
      this.packets.get(path)?.source === source &&
      confirmsReadback(body, action.listing)
    ) {
      return source;
    }
  }

  private trackCheckout(
    segment: ShellSegment,
    line: number
  ): Checkout | undefined {
    const { words, cwd, before } = segment;
    const [binary, verb, operation, ...args] = words;
    if (binary !== "git" || before?.endsWith("$(")) {
      return;
    }
    if (cwd && (verb === "switch" || verb === "checkout")) {
      this.branches.delete(cwd);
    }
    if (verb !== "worktree") {
      return;
    }
    if (operation === "remove") {
      const path = shellDirectory(
        args.find((word) => !word.startsWith("-")),
        cwd
      );
      if (path) {
        this.branches.delete(path);
      }
    }
    if (operation === "add" && args[0] === "-b") {
      const branch = namedBranchValue(args[1]);
      const path = shellDirectory(args[2], cwd);
      if (branch && path) {
        const source = { branch, origin: line };
        this.branches.set(path, { source, settled: false });
        return { kind: "checkout", path, source };
      }
    }
  }
}

function confirmsWorktree(body: string, branch: string): boolean {
  return (
    worktreeReceipt.test(body) ||
    body.split("\n").some((line) => line.trim() === `## ${branch}`)
  );
}

function confirmsPacket(body: string, { detached, path }: Pin): boolean {
  return (
    (detached && detachedReceipt.test(body)) ||
    Array.from(body.matchAll(digestReceipt), (match) => match[1]).includes(
      `${path}/diff.patch`
    )
  );
}

function confirmsReadback(body: string, listing: boolean): boolean {
  if (!listing) {
    return reviewResult.test(body);
  }
  const files = new Set(
    Array.from(body.matchAll(resultFiles), (match) => match[1])
  );
  return Array.from(body.matchAll(successfulLanes)).some((match) =>
    files.has(match[1])
  );
}

function reviewDiffs(segments: readonly ShellSegment[]) {
  const bindings = new Map<string, string>();
  const heads = new Set(["HEAD"]);
  return segments.flatMap(({ words, cwd, before }) => {
    const [binary, verb, base, head, redirect, operand] = words;
    if (before?.endsWith("$(")) {
      const variable = headBinding.exec(before)?.[1];
      if (variable && words.join(" ") === "git rev-parse HEAD") {
        heads.add(`$${variable}`);
      }
      return [];
    }
    const binding =
      words.length === 1 && binary ? pathBinding.exec(binary) : undefined;
    if (binding?.[1]) {
      rememberPathBinding(binding[1], binding[2], cwd, bindings);
      heads.delete(`$${binding[1]}`);
    }
    if (
      !(
        cwd &&
        binary === "git" &&
        verb === "diff" &&
        redirect === ">" &&
        words.length === 6
      )
    ) {
      return [];
    }
    const file = reviewPath(operand, cwd, bindings);
    if (!(file && posix.basename(file) === "diff.patch")) {
      return [];
    }
    const path = posix.dirname(file);
    return [
      {
        cwd: base && head && revision.test(base) && heads.has(head) ? cwd : "",
        path,
        detached: segments.some((segment) =>
          detachedCheckout(segment, cwd, head)
        ),
      },
    ];
  });
}

function rememberPathBinding(
  name: string,
  value: string | undefined,
  cwd: string | undefined,
  bindings: Map<string, string>
): void {
  const path = shellDirectory(value, cwd);
  if (path) {
    bindings.set(name, path);
  } else {
    bindings.delete(name);
  }
}

function detachedCheckout(
  segment: ShellSegment,
  source: string,
  head?: string
): boolean {
  const { words, cwd, before } = segment;
  return Boolean(
    cwd === source &&
      !before?.endsWith("$(") &&
      words[0] === "git" &&
      words[1] === "worktree" &&
      words[2] === "add" &&
      words[3] === "--detach" &&
      head &&
      words[5] === head
  );
}

function reviewPath(
  value: string | undefined,
  cwd: string | undefined,
  bindings: ReadonlyMap<string, string> = new Map()
): string | undefined {
  const reference = variablePath.exec(value ?? "");
  const bound = reference?.[1] && bindings.get(reference[1]);
  const path =
    bound && reference?.[2]
      ? shellDirectory(reference[2], bound)
      : shellDirectory(value, cwd);
  if (path && reviewDirectory.test(posix.dirname(path))) {
    return path;
  }
}

function reviewRead(
  segments: readonly ShellSegment[]
): Omit<Read, "kind" | "source"> | undefined {
  if (
    segments.some(
      ({ words, before }) =>
        before?.endsWith("$(") || !readCommands.has(words[0] ?? "")
    )
  ) {
    return;
  }
  const matches = segments.flatMap(({ words, cwd }, index) => {
    const [program, operand, third, fourth] = words;
    const file = program === "cat" && reviewPath(operand, cwd);
    if (file && posix.basename(file) === "status.txt") {
      return [{ path: posix.dirname(file), listing: true }];
    }
    if (
      cwd &&
      reviewDirectory.test(cwd) &&
      program === "for" &&
      operand &&
      third === "in" &&
      fourth === "result-*.md" &&
      words.length === 4 &&
      segments[index + 1]?.words.join(" ") === `do echo === $${operand}` &&
      segments[index + 2]?.words.join(" ") === `cat $${operand}` &&
      segments[index + 3]?.words.join(" ") === "echo" &&
      segments[index + 4]?.words.join(" ") === "done"
    ) {
      return [{ path: cwd, listing: false }];
    }
    return [];
  });
  return unique(matches);
}

const headBinding = /^([A-Z][A-Z0-9_]*)=\$\($/;
const pathBinding = /^([A-Z][A-Z0-9_]*)=(.*)$/;
const variablePath = /^\$([A-Z][A-Z0-9_]*)\/(.+)$/;
const reviewDirectory = /(?:\/review\/gen\d+|\/review-g\d+)$/;
const revision = /^(?:HEAD|[\da-f]{7,64}|\$[A-Z][A-Z0-9_]*)$/;
const worktreeReceipt = /^HEAD is now at [\da-f]{7,64}\b/m;
const digestReceipt = /(?:^|\s)[\da-f]{64}[ \t]+(\/\S+\/diff\.patch)(?=\s|$)/gm;
const detachedReceipt =
  /(?:^|\s)\/\S+\/workflow-review-worktrees\/\S+(?=\s|$)/m;
const gitError = /^(?:fatal|error):/m;
const reviewResult = /^===[ \t]+result-[\w-]+\.md[ \t]*\r?\n\S/m;
const successfulLanes = /(?:^|\s)([\w-]+)\s+exit=0\b/g;
const resultFiles = /\bresult-([\w-]+)\.md\b/g;
const readCommands = new Set([
  "cd",
  "for",
  "do",
  "cat",
  "echo",
  "done",
  "grep",
  "sleep",
  "ls",
]);
