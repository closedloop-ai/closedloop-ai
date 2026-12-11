const COMMAND_BOUNDARY = new Set([
  "",
  " ",
  "\t",
  "\r",
  "\n",
  "|",
  "&",
  ";",
  ">",
  "<",
]);

const SEGMENT_BREAK = new Set(["&", "|", ";", "(", ")"]);

const LEADING_ASSIGNMENTS = /^(?:[A-Za-z_][A-Za-z0-9_]*=\S*\s+)+/;

const HEREDOC_OPENER = /<<-?\s*(['"]?)([A-Za-z_][A-Za-z0-9_]*)\1/;

const WHITESPACE = /\s/;

function stripComment(line: string): string {
  let quote: string | undefined;
  for (let index = 0; index < line.length; index += 1) {
    const char = line.charAt(index);
    if (quote !== undefined) {
      if (char === quote) {
        quote = undefined;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (
      char === "#" &&
      (index === 0 || WHITESPACE.test(line.charAt(index - 1)))
    ) {
      return line.slice(0, index);
    }
  }
  return line;
}

function executableLines(run: string): string[] {
  const lines: string[] = [];
  let heredocDelimiter: string | undefined;
  for (const raw of run.split("\n")) {
    if (heredocDelimiter !== undefined) {
      if (raw.trim() === heredocDelimiter) {
        heredocDelimiter = undefined;
      }
      continue;
    }
    const line = stripComment(raw);
    heredocDelimiter = HEREDOC_OPENER.exec(line)?.[2];
    lines.push(line);
  }
  return lines;
}

function commandSegments(line: string): string[] {
  const segments: string[] = [];
  let current = "";
  let quote: string | undefined;
  for (let index = 0; index < line.length; index += 1) {
    const char = line.charAt(index);
    if (quote !== undefined) {
      current += char;
      if (char === quote) {
        quote = undefined;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      current += char;
      continue;
    }
    if (SEGMENT_BREAK.has(char)) {
      segments.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  segments.push(current);
  return segments;
}

const GLOB_SPECIALS = /[.+^${}()|[\]\\]/g;

function globToRegExp(glob: string): RegExp {
  let source = "";
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob.charAt(index);
    if (char === "?") {
      source += "[^/]";
      continue;
    }
    if (char !== "*") {
      source += char.replace(GLOB_SPECIALS, String.raw`\$&`);
      continue;
    }
    if (glob.charAt(index + 1) === "*") {
      source += ".*";
      index += 1;
      continue;
    }
    source += "[^/]*";
  }
  return new RegExp(`^${source}$`);
}

export function pathTriggersFilter(
  patterns: readonly string[],
  changedPath: string
): boolean {
  let matched = false;
  for (const pattern of patterns) {
    const negated = pattern.startsWith("!");
    const glob = negated ? pattern.slice(1) : pattern;
    if (!globToRegExp(glob).test(changedPath)) {
      continue;
    }
    if (negated) {
      return false;
    }
    matched = true;
  }
  return matched;
}

export function runsCommand(run: string, command: string): boolean {
  for (const line of executableLines(run)) {
    for (const segment of commandSegments(line)) {
      const invocation = segment.trimStart().replace(LEADING_ASSIGNMENTS, "");
      if (
        invocation.startsWith(command) &&
        COMMAND_BOUNDARY.has(invocation.charAt(command.length))
      ) {
        return true;
      }
    }
  }
  return false;
}
