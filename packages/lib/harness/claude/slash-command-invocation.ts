const COMMAND_TAG_RE =
  /<(command-name|command-message|command-args)>([^<]*)<\/\1>/g;

const WHITESPACE_ONLY_RE = /^\s*$/;

const UNTERMINATED_COMMAND_TAG_RE =
  /^\s*<(command-name|command-message|command-args)>([^<]*)$/;

export const COMMAND_NAME_TAG = "command-name";
export const COMMAND_MESSAGE_TAG = "command-message";
export const COMMAND_ARGS_TAG = "command-args";

export type SlashCommandInvocation = {
  name: string;
  message: string | null;
  args: string | null;
  start: number;
  end: number;
};

type CommandTagMatch = {
  tag: string;
  content: string;
  start: number;
  end: number;
};

export function normalizeSlashCommandName(name: string): string {
  const trimmed = name.trim();
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
}

export function findSlashCommandInvocations(
  text: string
): SlashCommandInvocation[] {
  const invocations: SlashCommandInvocation[] = [];
  let run: CommandTagMatch[] = [];
  for (const match of collectCommandTags(text)) {
    if (!continuesRun(text, run, match)) {
      pushInvocation(invocations, run);
      run = [];
    }
    run.push(match);
  }
  pushInvocation(invocations, run);
  absorbTruncatedTrailingField(invocations, run, text);
  return invocations;
}

function absorbTruncatedTrailingField(
  invocations: SlashCommandInvocation[],
  run: readonly CommandTagMatch[],
  text: string
): void {
  const last = invocations.at(-1);
  const runEnd = run.at(-1)?.end;
  if (!last || runEnd === undefined || last.end !== runEnd) {
    return;
  }
  const match = UNTERMINATED_COMMAND_TAG_RE.exec(text.slice(runEnd));
  if (!match || run.some((member) => member.tag === match[1])) {
    return;
  }
  const content = nonEmptyContent(match[2]);
  if (match[1] === COMMAND_MESSAGE_TAG) {
    last.message = content;
  }
  if (match[1] === COMMAND_ARGS_TAG) {
    last.args = content;
  }
  last.end = text.length;
}

function continuesRun(
  text: string,
  run: readonly CommandTagMatch[],
  match: CommandTagMatch
): boolean {
  const previous = run.at(-1);
  if (previous === undefined) {
    return false;
  }
  if (run.some((member) => member.tag === match.tag)) {
    return false;
  }
  return WHITESPACE_ONLY_RE.test(text.slice(previous.end, match.start));
}

function collectCommandTags(text: string): CommandTagMatch[] {
  const matches: CommandTagMatch[] = [];
  for (const match of text.matchAll(COMMAND_TAG_RE)) {
    const start = match.index ?? 0;
    matches.push({
      tag: match[1],
      content: match[2],
      start,
      end: start + match[0].length,
    });
  }
  return matches;
}

function pushInvocation(
  invocations: SlashCommandInvocation[],
  run: readonly CommandTagMatch[]
): void {
  const first = run.at(0);
  const last = run.at(-1);
  if (!(first && last)) {
    return;
  }
  const rawName = findTagContent(run, COMMAND_NAME_TAG);
  if (rawName === null || rawName.length === 0) {
    return;
  }
  invocations.push({
    name: normalizeSlashCommandName(rawName),
    message: nonEmptyContent(findTagContent(run, COMMAND_MESSAGE_TAG)),
    args: nonEmptyContent(findTagContent(run, COMMAND_ARGS_TAG)),
    start: first.start,
    end: last.end,
  });
}

export function isNamedSlashCommandInvocation(
  invocation: SlashCommandInvocation
): boolean {
  return invocation.name !== "/";
}

function findTagContent(
  run: readonly CommandTagMatch[],
  tag: string
): string | null {
  return run.find((match) => match.tag === tag)?.content ?? null;
}

function nonEmptyContent(content: string | null): string | null {
  if (content === null) {
    return null;
  }
  const trimmed = content.trim();
  return trimmed.length > 0 ? trimmed : null;
}
