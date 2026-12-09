import { shellBody, shellFailed } from "./git-command.ts";
import type { ResultRecord } from "./model.ts";
import { namedBranchValue } from "./segment-prompts.ts";
import { str } from "./transcript-fields.ts";

export function compressedPushDestination(
  result: ResultRecord
): string | undefined {
  const line = onlySummary(result);
  const ref = line && pushedRef.exec(line)?.[1];
  const branch = namedBranchValue(ref);
  return branch && branch !== "HEAD" ? branch : undefined;
}

export function compressedPullCreate(
  text: string
): { number: string; url?: string } | undefined {
  const lines = summaryLines(shellBody(text));
  const created =
    lines?.length === 1 ? createdPull.exec(lines[0] ?? "") : undefined;
  if (created?.[1]) {
    return { number: created[1], url: created[2] };
  }
}

function onlySummary(result: ResultRecord): string | undefined {
  if (result.failed || shellFailed(result)) {
    return;
  }
  const body =
    shellBody(result.text).trim() || (str(result.data.stdout) ?? "").trim();
  const lines = summaryLines(body);
  return lines?.length === 1 ? lines[0] : undefined;
}

function summaryLines(text: string): string[] | undefined {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.some((line) => failureLine.test(line))) {
    return;
  }
  return lines.filter((line) => summaryLine.test(line));
}

const summaryLine = /^ok(?:\s|$)/;
const pushedRef = /^ok(?: ✓)? ((?:[\w.+-]+\/)*[\w.+-]+)$/;
const createdPull = /^ok created #([1-9]\d*)(?:[ \t]+(\S+))?$/;
const failureLine =
  /^(?:error\b|fatal:|!\s*\[(?:remote )?rejected\]|remote: error\b)/i;
