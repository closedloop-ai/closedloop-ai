import { AuditAction } from "@repo/api/src/types/audit";
import type { ArtifactMutationAuditChange } from "@/app/audit/artifact-mutation-audit-event";
import { dispatchSingleArtifactMutationAudits } from "@/app/audit/single-artifact-mutation-audit";

type SessionGroupingChange = {
  artifactId: string;
  before: string | null;
  after: string | null;
};

export type SessionUpdateSideEffectFacts = {
  projectChange?: SessionGroupingChange;
};

export function emitSessionUpdateSideEffects(
  input: { organizationId: string; sessionId: string; userId: string },
  written: SessionUpdateSideEffectFacts
): void {
  const changes: ArtifactMutationAuditChange[] = [];
  if (written.projectChange) {
    changes.push({
      action: AuditAction.ArtifactProjectChanged,
      objectId: written.projectChange.artifactId,
      before: written.projectChange.before,
      after: written.projectChange.after,
    });
  }
  dispatchSingleArtifactMutationAudits({
    organizationId: input.organizationId,
    userId: input.userId,
    changes,
  });
}
