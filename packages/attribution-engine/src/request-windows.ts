import { type CaptureGraph, NodeKind } from "./graph-model.ts";
import { UsageSource } from "./model.ts";

export function requestWindows(graph: CaptureGraph): RequestWindow[] {
  let previous = 0;
  let cursor = 0;
  let anchor: number | undefined;
  const prompts = graph.nodes.filter(({ kind }) => kind === NodeKind.Prompt);
  return graph.ledger.requests.map((request) => {
    while (
      (prompts[cursor]?.line ?? Number.POSITIVE_INFINITY) <= request.firstLine
    ) {
      anchor = prompts[cursor]?.line;
      cursor += 1;
    }
    const first = Math.min(
      request.firstLine,
      Math.max(previous + 1, anchor ?? 1)
    );
    if (request.source !== UsageSource.Advisor) {
      previous = Math.max(previous, request.lastLine);
    }
    return { id: request.id, first, close: request.lastLine, anchor };
  });
}

export type RequestWindow = {
  id: string;
  first: number;
  close: number;
  anchor?: number;
};
