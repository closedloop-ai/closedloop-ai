import type { NormalizedSession } from "@repo/lib/harness/types";

export type ParsedTranscriptSession = NormalizedSession & {
  skippedEntries?: readonly { lineNumber: number }[];
  sourceSections?: {
    messages: readonly number[];
    tools: readonly number[];
    subagents: readonly number[];
  };
};
