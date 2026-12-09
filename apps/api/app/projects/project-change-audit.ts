import { AuditAction, AuditObjectType } from "@repo/api/src/types/audit";
import type { Priority } from "@repo/api/src/types/common";
import type { ProjectStatus } from "@repo/api/src/types/project";
import {
  type AuditActor,
  type AuditEmitInput,
  dispatchAuditEvents,
} from "@/app/audit/audit-emit-service";

export type AuditedProjectFields = {
  status: ProjectStatus;
  priority: Priority | null;
};

export function dispatchProjectChangeAuditEvents(params: {
  organizationId: string;
  projectId: string;
  actor: AuditActor;
  before: AuditedProjectFields;
  after: AuditedProjectFields;
}): void {
  const events: AuditEmitInput[] = [];

  if (params.before.status !== params.after.status) {
    events.push({
      organizationId: params.organizationId,
      actor: params.actor,
      action: AuditAction.ProjectStatusChanged,
      objectType: AuditObjectType.Project,
      objectId: params.projectId,
      detail: { from: params.before.status, to: params.after.status },
    });
  }

  if (params.before.priority !== params.after.priority) {
    events.push({
      organizationId: params.organizationId,
      actor: params.actor,
      action: AuditAction.ProjectPriorityChanged,
      objectType: AuditObjectType.Project,
      objectId: params.projectId,
      detail: { from: params.before.priority, to: params.after.priority },
    });
  }

  if (events.length === 0) {
    return;
  }

  dispatchAuditEvents(events);
}
