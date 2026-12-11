import type { SessionLinkedArtifact } from "@repo/api/src/types/agent-session";
import { parseTypedArtifactSlug } from "@repo/api/src/types/artifact-slug-parse";
import {
  ArtifactRefTargetKind,
  isHigherPrecedenceArtifactRole,
  roleFromMethod,
  type SyncedArtifactRef,
} from "@repo/api/src/types/session-artifact-link";

export function projectLocalLinkedArtifacts(
  refs: readonly SyncedArtifactRef[] | undefined
): SessionLinkedArtifact[] {
  if (!refs?.length) {
    return [];
  }
  const bySlug = new Map<string, SessionLinkedArtifact>();
  for (const ref of refs) {
    if (ref.kind !== ArtifactRefTargetKind.ClosedloopArtifact) {
      continue;
    }
    const parsed = parseTypedArtifactSlug(ref.slug);
    if (!parsed) {
      continue;
    }
    const role = roleFromMethod(ref.method, ref.isPrimary);
    const existing = bySlug.get(parsed.identitySlug);
    if (!existing) {
      bySlug.set(parsed.identitySlug, {
        id: parsed.identitySlug,
        slug: parsed.canonicalSlug,
        name: null,
        documentType: parsed.documentType,
        role,
      });
      continue;
    }
    if (
      existing.role !== null &&
      isHigherPrecedenceArtifactRole(role, existing.role)
    ) {
      existing.role = role;
    }
  }
  return [...bySlug.values()];
}
