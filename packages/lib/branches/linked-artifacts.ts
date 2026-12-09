import type { BranchLinkedArtifact } from "@repo/api/src/types/branch";
import { buildSlugPrefixAlternation } from "@repo/api/src/types/slug-prefix";

const BRANCH_NAME_SLUG_RE = new RegExp(
  String.raw`\b(${buildSlugPrefixAlternation()})-(\d+)\b`,
  "gi"
);

export function deriveLinkedArtifactsFromBranchName(
  branchName: string
): BranchLinkedArtifact[] {
  const seen = new Set<string>();
  const artifacts: BranchLinkedArtifact[] = [];
  for (const match of branchName.matchAll(BRANCH_NAME_SLUG_RE)) {
    const slug = `${match[1].toUpperCase()}-${match[2]}`;
    if (!seen.has(slug)) {
      seen.add(slug);
      artifacts.push({ slug });
    }
  }
  return artifacts;
}
