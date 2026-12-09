import {
  type ArtifactMutationAuditChange,
  buildArtifactMutationAuditEvent,
} from "./artifact-mutation-audit-event";
import { dispatchAuditEvents, userAuditActor } from "./audit-emit-service";

export function dispatchSingleArtifactMutationAudits(input: {
  organizationId: string;
  userId: string;
  changes: readonly ArtifactMutationAuditChange[];
}): void {
  try {
    const actor = userAuditActor(input.userId);
    const events = input.changes.flatMap((change) => {
      const event = buildArtifactMutationAuditEvent({
        organizationId: input.organizationId,
        actor,
        change,
      });
      return event ? [event] : [];
    });
    if (events.length > 0) {
      dispatchAuditEvents(events);
    }
  } catch {}
}
