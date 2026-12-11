const QUOTED_SPAN_RE = /'[^']*'|"[^"]*"/g;

const QUOTE_FILLER_CHAR = "_";

const ENV_ASSIGNMENT_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;

const WHITESPACE_RE = /\s+/;

const REDIRECTION_ADJACENT = new Set([">", "&"]);

const SYSTEM_BIN_DIR_RE =
  /^\/(?:usr\/(?:local\/)?)?s?bin\/$|^\/opt\/homebrew\/(?:s?bin)\/$/;

const SCRIPT_INVOCATION_RE = /\/|\.(?:sh|bash|zsh|py|rb|pl|mjs|cjs|js)$/;

const PACKAGE_BIN_DIR_RE =
  /(?:^|\/)(?:node_modules\/\.bin|\.?venv\/bin|env\/bin|vendor\/bin)\/$/;

const HEREDOC_START_RE = /(?<!<)<<-?(?!<)\s*(['"]?)([A-Za-z_][\w-]*)\1/;

export const MAX_WRAPPER_TOKENS = 3;

export function blankQuotedSpans(command: string): string {
  return command.replace(QUOTED_SPAN_RE, (span) => {
    const last = span.at(-1) ?? "";
    const filler = QUOTE_FILLER_CHAR.repeat(Math.max(0, span.length - 2));
    return `${span[0]}${filler}${last}`;
  });
}

export function headToken(token: string): string {
  const lastSlash = token.lastIndexOf("/");
  if (lastSlash < 0) {
    return token.toLowerCase();
  }
  const directory = token.slice(0, lastSlash + 1);
  if (!SYSTEM_BIN_DIR_RE.test(directory)) {
    return token.toLowerCase();
  }
  return token.slice(lastSlash + 1).toLowerCase();
}

function isEnvAssignment(token: string): boolean {
  return ENV_ASSIGNMENT_RE.test(token);
}

function isFlagValueShaped(token: string): boolean {
  return (
    token.includes("/") ||
    token.includes("=") ||
    token.includes(":") ||
    token.includes(".")
  );
}

export function isScriptInvocation(token: string): boolean {
  return SCRIPT_INVOCATION_RE.test(token);
}

export function firstNonEnvIndex(tokens: string[]): number {
  let index = 0;
  while (index < tokens.length && isEnvAssignment(tokens[index])) {
    index++;
  }
  return index;
}

const WORD_BOUNDARY_CHARS = new Set([";", "&", "|", "(", ")"]);

function opensComment(command: string, index: number): boolean {
  if (command[index] !== "#") {
    return false;
  }
  const previous = command[index - 1];
  return (
    previous === undefined ||
    WHITESPACE_RE.test(previous) ||
    WORD_BOUNDARY_CHARS.has(previous)
  );
}

function separatorLengthAt(command: string, index: number): number {
  const char = command[index];
  if (char === "\n" || char === ";" || char === "|") {
    return command[index + 1] === "|" && char === "|" ? 2 : 1;
  }
  if (char !== "&") {
    return 0;
  }
  if (command[index + 1] === "&") {
    return 2;
  }
  const previous = command[index - 1];
  const next = command[index + 1];
  const adjacent =
    (previous !== undefined && REDIRECTION_ADJACENT.has(previous)) ||
    (next !== undefined && REDIRECTION_ADJACENT.has(next));
  return adjacent ? 0 : 1;
}

export function splitSegments(command: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (let i = 0; i < command.length; i++) {
    const char = command[i];
    if (quote !== null) {
      current += char;
      quote = char === quote ? null : quote;
      continue;
    }
    if (char === "\\") {
      current += char + (command[i + 1] ?? "");
      i++;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      current += char;
      continue;
    }
    if (opensComment(command, i)) {
      while (i < command.length && command[i] !== "\n") {
        i++;
      }
      i--;
      continue;
    }
    const separator = separatorLengthAt(command, i);
    if (separator > 0) {
      segments.push(current);
      current = "";
      i += separator - 1;
      continue;
    }
    current += char;
  }
  segments.push(current);
  return segments;
}

export function segmentTokens(segment: string): string[] {
  return segment.trim().split(WHITESPACE_RE).filter(Boolean);
}

export function packageBinaryName(token: string): string | null {
  const lastSlash = token.lastIndexOf("/");
  if (lastSlash < 0) {
    return null;
  }
  const directory = token.slice(0, lastSlash + 1);
  return PACKAGE_BIN_DIR_RE.test(directory)
    ? token.slice(lastSlash + 1).toLowerCase()
    : null;
}

export function stripHeredocBodies(command: string): string {
  if (!command.includes("<<")) {
    return command;
  }
  const kept: string[] = [];
  let delimiter: string | null = null;
  for (const line of command.split("\n")) {
    if (delimiter !== null) {
      if (line.trim() === delimiter) {
        delimiter = null;
      }
      continue;
    }
    const opener = HEREDOC_START_RE.exec(line);
    delimiter = opener?.[2] ?? null;
    kept.push(opener === null ? line : line.replace(opener[0], " "));
  }
  return kept.join("\n");
}

export type BareToken = { token: string; index: number };

export function bareTokensAfter(
  tokens: string[],
  headIndex: number,
  limit: number,
  valueFlags?: ReadonlySet<string>
): BareToken[] {
  const found: BareToken[] = [];
  let priorFlag: string | null = null;
  for (let i = headIndex + 1; i < tokens.length && found.length < limit; i++) {
    const token = tokens[i];
    if (token.startsWith("-")) {
      priorFlag = token;
      continue;
    }
    if (priorFlag !== null && valueFlags?.has(priorFlag)) {
      priorFlag = null;
      continue;
    }
    if (found.length === 0 && priorFlag !== null && isFlagValueShaped(token)) {
      priorFlag = null;
      continue;
    }
    found.push({ token: token.toLowerCase(), index: i });
    priorFlag = null;
  }
  return found;
}
