import { stablePath, unquote } from "./evidence-terms.ts";
import type { CallRecord } from "./model.ts";
import { shellLiterals } from "./shell-literal.ts";
import { str } from "./transcript-fields.ts";

export const TransportKind = { Stdout: "stdout", File: "file" } as const;
export type HandbackTransport =
  | { kind: typeof TransportKind.Stdout }
  | { kind: typeof TransportKind.File; path: string };

export function handbackTransport(
  record: CallRecord
): HandbackTransport | undefined {
  const command = shellText(record);
  if (!(command && directCli.test(command))) {
    return;
  }
  const words = shellLiterals(command);
  if (!words?.length) {
    return;
  }
  const redirect = words.findIndex(({ redirects }) => redirects);
  if (redirect < 0) {
    return record.args.run_in_background === true
      ? undefined
      : { kind: TransportKind.Stdout };
  }
  const target = words[redirect + 1];
  if (redirect === words.length - 2 && target && !target.redirects) {
    const path = stablePath(target.value, workingDirectory(record));
    if (path) {
      return { kind: TransportKind.File, path };
    }
  }
}

export function handbackReadPath(record: CallRecord): string | undefined {
  const name = record.name.toLowerCase();
  if (name === "read" || name === "read_file") {
    return explicitFilePath(record);
  }
  const command = shellText(record);
  if (!(command && cat.test(command))) {
    return;
  }
  const words = shellLiterals(command);
  const target = words?.[1];
  if (words?.length === 2 && target && !target.redirects) {
    return stablePath(target.value, workingDirectory(record));
  }
}

export function literalClaudePrompt(record: CallRecord): string | undefined {
  const command = shellText(record);
  if (!command?.startsWith("claude")) {
    return;
  }
  const words = shellLiterals(command);
  const prompt = words?.[2];
  if (
    words?.length === 3 &&
    words[0]?.value === "claude" &&
    words[1]?.value === "-p" &&
    prompt &&
    !prompt.redirects &&
    !unquote(prompt.value).startsWith("-")
  ) {
    return unquote(prompt.value);
  }
}

export function explicitFilePath(record: CallRecord): string | undefined {
  const value = str(
    record.args.file_path ?? record.args.filePath ?? record.args.path
  );
  return value ? stablePath(value, workingDirectory(record)) : undefined;
}

function shellText(record: CallRecord): string | undefined {
  return str(record.args.command ?? record.args.cmd)?.trim();
}

function workingDirectory(record: CallRecord): string | undefined {
  return str(record.args.workdir ?? record.args.cwd) ?? record.cwd;
}

const directCli = /^(?:claude[ \t]+-p|codex[ \t]+exec)(?:[ \t]|$)/;
const cat = /^cat[ \t]/;
