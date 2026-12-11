import { ArtifactRefMethod } from "@repo/api/src/types/session-artifact-link";
import {
  BRANCH_PUSH_METHOD_VALUES,
  BRANCH_WRITE_METHOD_VALUES,
} from "../../database/db-constants.js";
import type { ArtifactRefRecord } from "./artifact-ref-record.js";

const BRANCH_WRITE_METHODS: ReadonlySet<string> = new Set(
  BRANCH_WRITE_METHOD_VALUES
);
const BRANCH_PUSH_METHODS: ReadonlySet<string> = new Set(
  BRANCH_PUSH_METHOD_VALUES
);

const CONFIDENCE_RANK: Record<string, number> = {
  harness_record: 6,
  mcp_call: 5,
  url_match: 4,
  slug_match_in_prose: 3,
  slug_match_in_branch: 2,
  pr_mention_in_prose: 1,
  branch_mention_in_prose: 1,
};

function evidenceRank(ref: ArtifactRefRecord): number {
  if (ref.targetKind === "branch") {
    if (BRANCH_PUSH_METHODS.has(ref.method)) {
      return 2;
    }
    if (BRANCH_WRITE_METHODS.has(ref.method)) {
      return 1;
    }
  }
  if (
    ref.targetKind === "pull_request" &&
    ref.relation === "reviewed" &&
    ref.method === ArtifactRefMethod.PrReviewFeedbackCommand
  ) {
    return 1;
  }
  return 0;
}

export function deduplicateRefs(
  refs: ArtifactRefRecord[]
): ArtifactRefRecord[] {
  const map = new Map<string, ArtifactRefRecord>();
  for (const ref of refs) {
    const key = `${ref.targetKind}|${ref.targetIdentity}|${ref.relation}`;
    const existing = map.get(key);
    const confidence = (r: ArtifactRefRecord) =>
      CONFIDENCE_RANK[r.confidence] ?? 0;
    if (
      !existing ||
      confidence(ref) > confidence(existing) ||
      (confidence(ref) === confidence(existing) &&
        evidenceRank(ref) > evidenceRank(existing))
    ) {
      map.set(key, ref);
    }
  }
  return [...map.values()];
}

const PRIMARY_METHOD_PRECEDENCE: string[] = [
  ArtifactRefMethod.McpToolCall,
  ArtifactRefMethod.UrlInMessage,
  ArtifactRefMethod.SlugInCwd,
  ArtifactRefMethod.SlugInBranch,
  ArtifactRefMethod.SlugInSessionSlug,
  ArtifactRefMethod.SlugInMessage,
];

export function selectPrimary(refs: ArtifactRefRecord[]): ArtifactRefRecord[] {
  const clRefs = refs.filter((r) => r.targetKind === "closedloop_artifact");
  if (clRefs.length === 0) {
    return refs;
  }

  let bestMethod = -1;
  let bestRef: ArtifactRefRecord | null = null;
  let ambiguous = false;

  for (const ref of clRefs) {
    const rank = PRIMARY_METHOD_PRECEDENCE.indexOf(ref.method);
    if (rank === -1) {
      continue;
    }
    if (rank < bestMethod || bestMethod === -1) {
      bestMethod = rank;
      bestRef = ref;
      ambiguous = false;
    } else if (
      rank === bestMethod &&
      bestRef &&
      ref.targetIdentity !== bestRef.targetIdentity
    ) {
      ambiguous = true;
    }
  }

  if (bestRef && !ambiguous) {
    bestRef.isPrimary = true;
  }

  return refs;
}
