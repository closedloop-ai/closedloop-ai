import type { SessionMeshFeedbackKind } from "@repo/api/src/types/session-mesh";

export const FEEDBACK_EVENT_TYPE: Readonly<
  Record<SessionMeshFeedbackKind, string>
> = {
  useful: "delivery_useful",
  not_useful: "delivery_not_useful",
  cant_tell: "delivery_cant_tell",
  conflict_resolved: "conflict_resolved",
  coordination_overhead: "coordination_overhead",
};
