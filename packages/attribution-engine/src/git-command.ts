import { stablePath, unquote } from "./evidence-terms.ts";
import type { ResultRecord } from "./model.ts";
import { withoutCompressor } from "./output-compressor.ts";
import { shellLiterals, withoutLiteralInput } from "./shell-literal.ts";
import { integer, str } from "./transcript-fields.ts";

export function literalGit(
  command: string,
  cwd: string | undefined
): { args: string[]; directory?: string } | undefined {
  const clean = withoutCompressor(command).trim();
  if (!gitPrefix.test(clean)) {
    return;
  }
  const tokens = shellLiterals(withoutLiteralInput(clean));
  if (!tokens || tokens.some(({ redirects }) => redirects)) {
    return;
  }
  const words = tokens.map(({ value }) => unquote(value));
  const hasDirectory = words[1] === "-C";
  return {
    directory: stablePath((hasDirectory ? words[2] : cwd) ?? "", cwd),
    args: words.slice(hasDirectory ? 3 : 1),
  };
}

export function gitArguments(
  words: readonly string[],
  configOptions?: boolean
): { start: number; directory?: string } {
  if (!configOptions) {
    return words[1] === "-C"
      ? { start: 3, directory: words[2] ?? "" }
      : { start: 1 };
  }
  let start = 1;
  let directory: string | undefined;
  for (;;) {
    const [option, value] = [words[start], words[start + 1]];
    if (option === "-C" && directory === undefined) {
      directory = value ?? "";
    } else if (!(option === "-c" && value?.includes("="))) {
      return { start, directory };
    }
    start += 2;
  }
}

export function shellBody(value: string): string {
  return value.replace(outputPrefix, "");
}

export function shellReadback(result: ResultRecord): {
  visible: string;
  stored?: string;
} {
  return {
    visible: shellBody(result.text).trim(),
    stored: str(result.data.stdout)?.trim(),
  };
}

export function shellFailed(result: ResultRecord): boolean {
  const nativeCode = integer(result.data.exitCode ?? result.data.exit_code);
  return Boolean(nativeCode) || failedShell.test(result.text.slice(0, 300));
}

export function confirmedCheckoutBranch(
  result: ResultRecord,
  expected: string
): boolean {
  const { visible, stored } = shellReadback(result);
  const branches = new Set<string>();
  for (const text of [visible, stored, str(result.data.stderr)]) {
    if (!text) {
      continue;
    }
    if (detachedCheckout.test(text)) {
      return false;
    }
    for (const match of text.matchAll(namedCheckout)) {
      if (match[1]) {
        branches.add(match[1]);
      }
    }
  }
  return branches.size === 1 && branches.has(expected);
}

const gitPrefix = /^git[ \t]+/;
const outputPrefix =
  /^(?:(?:Chunk ID|Wall time|Process exited with code|Original token count):?[ \t]*[^\r\n]*\r?\n)*(?:Final output|Output):[ \t]*\r?\n/i;
const failedShell = /^Process exited with code[ \t]+-?[1-9]\d*\b/im;
const detachedCheckout = /^HEAD is now at [\da-f]{4,64}\b/im;
const namedCheckout =
  /^(?:Switched to (?:a new )?branch|Already on) '([^']+)'\r?$/gm;
