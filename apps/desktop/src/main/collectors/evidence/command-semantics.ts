import {
  bareTokensAfter,
  blankQuotedSpans,
  firstNonEnvIndex,
  headToken,
  isScriptInvocation,
  MAX_WRAPPER_TOKENS,
  segmentTokens,
  splitSegments,
} from "./command-tokens.js";

export const CommandEffect = {
  ReadOnly: "read_only",
  Mutating: "mutating",
  Unknown: "unknown",
} as const;
export type CommandEffect = (typeof CommandEffect)[keyof typeof CommandEffect];

const READ_ONLY_HEADS = new Set([
  "cat",
  "head",
  "tail",
  "less",
  "more",
  "nl",
  "tac",
  "rev",
  "strings",
  "xxd",
  "od",
  "hexdump",
  "wc",
  "file",
  "stat",
  "du",
  "df",
  "readlink",
  "realpath",
  "basename",
  "dirname",
  "grep",
  "egrep",
  "fgrep",
  "rg",
  "ag",
  "ack",
  "find",
  "fd",
  "locate",
  "which",
  "whereis",
  "type",
  "whatis",
  "apropos",
  "man",
  "ls",
  "dir",
  "tree",
  "pwd",
  "whoami",
  "id",
  "hostname",
  "uname",
  "date",
  "printenv",
  "history",
  "jobs",
  "ps",
  "uptime",
  "sort",
  "uniq",
  "cut",
  "tr",
  "column",
  "paste",
  "join",
  "comm",
  "fold",
  "expand",
  "unexpand",
  "seq",
  "echo",
  "printf",
  "diff",
  "cmp",
  "diff3",
  "jq",
  "yq",
  "xmllint",
]);

const MUTATING_HEADS = new Set([
  "rm",
  "rmdir",
  "mv",
  "cp",
  "mkdir",
  "touch",
  "ln",
  "chmod",
  "chown",
  "chgrp",
  "dd",
  "truncate",
  "tee",
  "install",
  "patch",
  "shred",
  "unlink",
]);

const NEUTRAL_HEADS = new Set([
  "cd",
  "pushd",
  "popd",
  "true",
  "false",
  "sleep",
  "test",
  "help",
]);

const MIXED_MODE_READ_SUBCOMMANDS = new Map<string, ReadonlySet<string>>([
  [
    "git",
    new Set([
      "status",
      "log",
      "show",
      "diff",
      "blame",
      "rev-parse",
      "rev-list",
      "describe",
      "shortlog",
      "reflog",
      "whatchanged",
      "grep",
      "ls-files",
      "ls-tree",
      "ls-remote",
      "cat-file",
      "count-objects",
      "verify-commit",
    ]),
  ],
  [
    "gh",
    new Set([
      "status",
      "auth status",
      "pr view",
      "pr list",
      "pr status",
      "pr diff",
      "pr checks",
      "repo list",
      "run view",
      "run list",
      "issue view",
      "issue list",
      "repo view",
      "workflow view",
      "workflow list",
      "release view",
      "release list",
      "cache list",
      "label list",
    ]),
  ],
  ["docker", new Set(["ps", "images", "logs", "inspect", "version", "info"])],
  ["kubectl", new Set(["get", "describe", "logs", "explain", "version"])],
  ["npm", new Set(["ls", "list", "view", "outdated"])],
  ["pnpm", new Set(["ls", "list", "outdated", "why"])],
  ["yarn", new Set(["list", "info", "why"])],
  ["cargo", new Set(["tree", "metadata"])],
  ["go", new Set(["list", "env", "version"])],
  ["brew", new Set(["list", "info", "outdated"])],
]);

const HEAD_WRITE_FLAGS = new Map<string, ReadonlySet<string>>([
  ["sed", new Set(["-i"])],
  ["perl", new Set(["-i"])],
  ["ruby", new Set(["-i"])],
  ["awk", new Set(["-i"])],
  ["gawk", new Set(["-i"])],
  ["sort", new Set(["-o", "--output"])],
  ["find", new Set(["-fprint", "-fprintf", "-fls"])],
  ["yq", new Set(["-i", "--inplace"])],
]);

const STREAM_PROCESSOR_HEADS = new Set(["sed", "awk", "gawk", "nawk"]);

const SCRIPT_WRITE_RE =
  /(?:^|[;{\s\d$/,'"])[wW]\s+\S|\/[gpiIme0-9]*w\b|\bsystem\s*\(|(?:print|printf)[^;'"]*>{1,2}\s*["']/;

const STREAM_PROCESSOR_INVOCATION_RE = /(?:^|[\s/|;&])(?:sed|awk|gawk|nawk)\s/;

const MAX_SUBCOMMAND_TOKENS = 2;

const MUTATING_ARGUMENT_RE =
  /(?:^|\s)(?:-delete|-exec(?:dir)?|-ok(?:dir)?|--in-place|--write|--fix|--fix-dry-run)\b/;

const SINGLE_QUOTED_SPAN_RE = /'[^']*'/g;

const NESTED_COMMAND_RE = /\$\(|[<>]\(|`/;

const REDIRECT_WRITE_RE =
  /(?:[0-9]+|&)?>{1,2}\s*(?![&>])(?!\/dev\/null\b)[^\s;|&]/;

function subcommandPaths(tokens: string[], headIndex: number): string[] {
  const found = bareTokensAfter(tokens, headIndex, MAX_SUBCOMMAND_TOKENS).map(
    ({ token }) => token
  );
  if (found.length < MAX_SUBCOMMAND_TOKENS) {
    return found;
  }
  return [found[0], found.join(" ")];
}

function matchesFlag(token: string, flag: string): boolean {
  if (
    token === flag ||
    token.startsWith(`${flag}.`) ||
    token.startsWith(`${flag}=`)
  ) {
    return true;
  }
  const isShortFlag = flag.length === 2 && flag.startsWith("-");
  if (!isShortFlag || token.startsWith("--") || !token.startsWith("-")) {
    return false;
  }
  return token.slice(1).includes(flag.slice(1));
}

function writesViaFlag(
  head: string,
  tokens: string[],
  headIndex: number
): boolean {
  const flags = HEAD_WRITE_FLAGS.get(head);
  if (!flags) {
    return false;
  }
  for (const token of tokens.slice(headIndex + 1)) {
    for (const flag of flags) {
      if (matchesFlag(token, flag)) {
        return true;
      }
    }
  }
  return false;
}

function headEffect(tokens: string[], headIndex: number): CommandEffect | null {
  const head = headToken(tokens[headIndex]);
  if (MUTATING_HEADS.has(head) || writesViaFlag(head, tokens, headIndex)) {
    return CommandEffect.Mutating;
  }
  if (STREAM_PROCESSOR_HEADS.has(head)) {
    return CommandEffect.ReadOnly;
  }
  const mixed = MIXED_MODE_READ_SUBCOMMANDS.get(head);
  if (mixed) {
    return subcommandPaths(tokens, headIndex).some((path) => mixed.has(path))
      ? CommandEffect.ReadOnly
      : CommandEffect.Unknown;
  }
  return READ_ONLY_HEADS.has(head) ? CommandEffect.ReadOnly : null;
}

function segmentEffect(segment: string): CommandEffect | "neutral" {
  const tokens = segmentTokens(segment);
  const start = firstNonEnvIndex(tokens);
  if (start >= tokens.length || NEUTRAL_HEADS.has(headToken(tokens[start]))) {
    return "neutral";
  }
  let examined = 0;
  for (let i = start; i < tokens.length && examined < MAX_WRAPPER_TOKENS; i++) {
    if (tokens[i].startsWith("-")) {
      continue;
    }
    examined++;
    const effect = headEffect(tokens, i);
    if (effect) {
      return effect;
    }
    if (isScriptInvocation(tokens[i])) {
      return CommandEffect.Unknown;
    }
  }
  return CommandEffect.Unknown;
}

function hasNestedCommand(command: string): boolean {
  return NESTED_COMMAND_RE.test(command.replace(SINGLE_QUOTED_SPAN_RE, ""));
}

function hasStreamProcessorScriptWrite(command: string): boolean {
  return (
    STREAM_PROCESSOR_INVOCATION_RE.test(command) &&
    SCRIPT_WRITE_RE.test(command)
  );
}

export function classifyCommandEffect(command: string): CommandEffect {
  const trimmed = command.trim();
  if (!trimmed) {
    return CommandEffect.Unknown;
  }
  const masked = blankQuotedSpans(trimmed);
  if (MUTATING_ARGUMENT_RE.test(masked) || REDIRECT_WRITE_RE.test(masked)) {
    return CommandEffect.Mutating;
  }
  if (hasStreamProcessorScriptWrite(trimmed)) {
    return CommandEffect.Mutating;
  }
  let sawReadOnly = false;
  for (const segment of splitSegments(masked)) {
    if (!segment.trim()) {
      continue;
    }
    const effect = segmentEffect(segment);
    if (effect === CommandEffect.Mutating) {
      return CommandEffect.Mutating;
    }
    if (effect === CommandEffect.Unknown) {
      return CommandEffect.Unknown;
    }
    if (effect === CommandEffect.ReadOnly) {
      sawReadOnly = true;
    }
  }
  if (!sawReadOnly || hasNestedCommand(trimmed)) {
    return CommandEffect.Unknown;
  }
  return CommandEffect.ReadOnly;
}

export function isRecognizedCommandHead(token: string): boolean {
  const head = headToken(token);
  return (
    READ_ONLY_HEADS.has(head) ||
    MUTATING_HEADS.has(head) ||
    NEUTRAL_HEADS.has(head) ||
    STREAM_PROCESSOR_HEADS.has(head) ||
    MIXED_MODE_READ_SUBCOMMANDS.has(head)
  );
}
