import { receiptFeatures } from "./ledger-scope.ts";

export const outputCompressor = "rtk";

export function uncompressedWords(
  words: readonly string[]
): readonly string[] | undefined {
  if (
    receiptFeatures.wrapperReceipts &&
    words[0] === outputCompressor &&
    compressedTools.has(words[1] ?? "")
  ) {
    return words.slice(1);
  }
}

export function withoutCompressor(command: string): string {
  return receiptFeatures.wrapperReceipts
    ? command.replace(compressedStart, "$1$2")
    : command;
}

const compressedTools = new Set(["git", "gh"]);
const compressedStart =
  /(^|[;&|(\n]|\$\()([ \t]*)rtk[ \t]+(?=(?:git|gh)(?:[ \t\n;&|)]|$))/g;
