import {
  isProjectStatus,
  type ProjectWithDetails,
} from "@repo/api/src/types/project";
import { isPriorityValue } from "@repo/design-system/lib/priority-order";
import {
  formatDateCompact,
  formatRelativeTime,
} from "../../shared/lib/date-utils";
import {
  getUserDisplayName,
  getUserInitials,
} from "../../shared/lib/user-utils";
import type {
  ProjectSummaryOwner,
  ProjectSummaryRow,
} from "./project-summary-row";

export const PROJECT_COMPLETION_POPULATION_LABEL = "documents";

export function toProjectSummaryRow(
  project: ProjectWithDetails,
  options: { now?: Date | number } = {}
): ProjectSummaryRow {
  const populationEmpty = project.completionPopulationEmpty === true;
  const targetDate = validInstant(project.targetDate);
  const updatedAt = validInstant(project.updatedAt);
  return {
    childTaskCount: populationEmpty ? 0 : null,
    code: project.slug,
    completionPercentage: populationEmpty ? null : project.completionPercentage,
    completionPopulationLabel: PROJECT_COMPLETION_POPULATION_LABEL,
    dueDateLabel: targetDate ? formatDateCompact(targetDate) : null,
    dueDateMs: targetDate ? targetDate.getTime() : null,
    id: project.id,
    name: project.name,
    owner: toProjectSummaryOwner(project),
    priority:
      project.priority && isPriorityValue(project.priority)
        ? project.priority
        : null,
    ...(isProjectStatus(project.status) ? { status: project.status } : {}),
    updatedAtMs: updatedAt ? updatedAt.getTime() : null,
    updatedLabel: updatedAt
      ? formatRelativeTime(updatedAt, options)
      : UNKNOWN_UPDATED_LABEL,
  };
}

function toProjectSummaryOwner(
  project: ProjectWithDetails
): ProjectSummaryOwner | null {
  const assignee = project.assignee;
  if (!assignee) {
    return null;
  }
  return {
    avatarUrl: assignee.avatarUrl ?? undefined,
    id: assignee.id,
    initials: getUserInitials(assignee.firstName, assignee.lastName),
    name: getUserDisplayName(assignee),
  };
}

const UNKNOWN_UPDATED_LABEL = "Unknown";

function validInstant(value: Date | string | null | undefined): Date | null {
  if (!value) {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}
