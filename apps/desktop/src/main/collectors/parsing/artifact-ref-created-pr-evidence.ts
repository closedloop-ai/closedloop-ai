import type { NormalizedToolUse } from "../types.js";
import { GH_PR_CREATE_HEAD_OUTPUT_RE } from "./artifact-ref-branch-patterns.js";
import { flattenTextValues } from "./parser-utils.js";

const GH_PR_CREATE_ALL_OUTPUT_RE = new RegExp(
  GH_PR_CREATE_HEAD_OUTPUT_RE.source,
  "g"
);

export type BranchWriteEvent = {
  toolIndex: number;
  branch: string;
  agentId: string | null;
};

export function createdPrHeadFromGhOutput(text: string): string | null {
  return text.match(GH_PR_CREATE_HEAD_OUTPUT_RE)?.[1] ?? null;
}

export function resolveCreatedPrHeadBranch(
  toolIndex: number,
  createAgentId: string | null,
  prRepo: string,
  sessionRepo: string | null,
  writeEvents: BranchWriteEvent[]
): { branch: string; via: string } | null {
  const sameTool = writeEvents
    .filter((e) => e.toolIndex === toolIndex)
    .at(-1)?.branch;
  if (sameTool) {
    return { branch: sameTool, via: "create_tool_evidence" };
  }
  const repoMatches = sessionRepo === null || prRepo === sessionRepo;
  const preceding = repoMatches
    ? writeEvents
        .filter((e) => e.toolIndex < toolIndex && e.agentId === createAgentId)
        .at(-1)?.branch
    : undefined;
  if (preceding) {
    return { branch: preceding, via: "preceding_write" };
  }
  return null;
}

export function resolveCreatedPrBaseRef(
  tu: NormalizedToolUse,
  createdRefCount: number
): string | null {
  if (!tu.output) {
    return null;
  }
  let resolved: string | null = null;
  let createLines = 0;
  for (const text of flattenTextValues(tu.output)) {
    for (const match of text.matchAll(GH_PR_CREATE_ALL_OUTPUT_RE)) {
      if (resolved !== null && resolved !== match[2]) {
        return null;
      }
      resolved = match[2] ?? null;
      createLines += 1;
    }
  }
  return createLines === createdRefCount ? resolved : null;
}
