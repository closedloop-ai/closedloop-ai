import { createHash } from "node:crypto";
import type {
  ArtifactRefConfidence,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
} from "@repo/api/src/types/session-artifact-link";

export type ArtifactRefRecord = {
  targetKind: ArtifactRefTargetKind;
  targetIdentity: string;
  relation: ArtifactRefRelation;
  method: string;
  evidence: string;
  observedAt: string;
  confidence: ArtifactRefConfidence;
  extractorVersion: number;
  isPrimary: boolean;
  repoFullName?: string;
  prNumber?: number;
  prUrl?: string;
  branchName?: string;
  sha?: string;
  baseRef?: string;
  message?: string;
  committedAt?: string;
  monitoredActivityOnly?: true;
  slug?: string;
  /** ISS-14805: the Storybook story id of a `storybook_story` ref. */
  storyId?: string;
  /** ISS-14805: the Storybook build base a `storybook_story` ref names. */
  deploymentUrl?: string;
};

export function canonicalKeyForRef(ref: ArtifactRefRecord): string {
  switch (ref.targetKind) {
    case "pull_request":
      return `${ref.repoFullName}#${ref.prNumber}`;
    case "branch":
      return `${ref.repoFullName ?? ""}:${ref.branchName}`;
    case "commit":
      return ref.sha ?? ref.targetIdentity;
    case "storybook_story":
      return ref.targetIdentity;
    default:
      return ref.slug ?? ref.targetIdentity;
  }
}

/** The deterministic id of a `session_artifact_links` row. */
export function artifactLinkId(
  sessionId: string,
  targetKind: string,
  canonicalNaturalKey: string,
  relation: string
): string {
  return createHash("sha256")
    .update(`${sessionId}|${targetKind}|${canonicalNaturalKey}|${relation}`)
    .digest("hex")
    .slice(0, 16);
}
