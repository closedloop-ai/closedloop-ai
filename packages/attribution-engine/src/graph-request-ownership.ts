import { type CaptureGraph, type Node, NodeKind } from "./graph-model.ts";
import { type LedgerRequest, processAtLine } from "./ledger.ts";
import { UsageSource } from "./model.ts";

export function bindByPosition(
  nodes: readonly Node[],
  requests: readonly LedgerRequest[],
  threads: CaptureGraph["ledger"]["threads"]
): void {
  const primary = requests.filter(
    (request) => request.source !== UsageSource.Advisor
  );
  const requestIds = new Set(primary.map((request) => request.id));
  const byWatermark = requestWatermarks(primary);
  const calls = new Map<string, Node>();
  let cursor = 0;
  for (const node of nodes) {
    while (
      (primary[cursor]?.firstLine ?? Number.POSITIVE_INFINITY) < node.line
    ) {
      cursor += 1;
    }
    if (node.kind === NodeKind.Prompt) {
      continue;
    }
    if (node.stepId) {
      calls.set(node.stepId, node);
    }
    const owner = node.nestedIn
      ? calls.get(node.nestedIn)?.requestId
      : undefined;
    if (owner) {
      node.requestId = owner;
      continue;
    }
    if (!(node.requestId && requestIds.has(node.requestId))) {
      node.requestId = watermarkRequest(
        node.itemWatermark,
        processAtLine(threads, node.line),
        byWatermark,
        primary[cursor]?.id
      );
    }
  }
}

function requestWatermarks(
  requests: readonly LedgerRequest[]
): Map<string, string | null> {
  const result = new Map<string, string | null>();
  for (const { id, sampledThrough, process } of requests) {
    if (sampledThrough !== undefined) {
      const key = `${process}:${sampledThrough}`;
      result.set(key, result.has(key) ? null : id);
    }
  }
  return result;
}

function watermarkRequest(
  watermark: number | undefined,
  process: number,
  requests: ReadonlyMap<string, string | null>,
  positional?: string
): string | undefined {
  return watermark === undefined
    ? positional
    : (requests.get(`${process}:${watermark}`) ?? undefined);
}
