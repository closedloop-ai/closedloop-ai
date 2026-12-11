import { receiptFeatures } from "./ledger-scope.ts";

export const queuedMergeDetail = "queued_merge";

export function queuedMergeReceipt(
  body: string,
  target: string | undefined
): string | undefined {
  if (!(receiptFeatures.mergeWrites && target)) {
    return;
  }
  const match = queuedMerge.exec(body.slice(0, 4000));
  return match &&
    `${match[1]}#${match[2]}`.toLowerCase() === target.toLowerCase()
    ? target
    : undefined;
}

const queuedMerge =
  /^(?:✓ )?Pull request ([\w.-]+\/[\w.-]+)#([1-9]\d*) will be (?:added to the merge queue|automatically merged)\b/m;
