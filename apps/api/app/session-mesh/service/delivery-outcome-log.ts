import type {
  SessionMeshDeliveryDispositionInput,
  SessionMeshFeedbackKind,
} from "@repo/api/src/types/session-mesh";
import { log } from "@repo/observability/log";

export const SESSION_MESH_DELIVERY_OUTCOME_EVENT =
  "session_mesh_delivery_outcome";

export type SessionMeshDeliveryOutcome =
  | SessionMeshDeliveryDispositionInput["status"]
  | SessionMeshFeedbackKind;

export function logSessionMeshDeliveryOutcome(
  organizationId: string,
  outcome: SessionMeshDeliveryOutcome,
  count: number
): void {
  if (!(Number.isSafeInteger(count) && count > 0)) {
    return;
  }
  log.info(
    JSON.stringify({
      level: "info",
      status: "ok",
      event: SESSION_MESH_DELIVERY_OUTCOME_EVENT,
      organizationId,
      outcome,
      count,
    })
  );
}
