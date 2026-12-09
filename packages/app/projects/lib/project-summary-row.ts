import type { ProjectStatus } from "@repo/api/src/types/project";
import type { PriorityValue } from "@repo/design-system/lib/priority-order";

export type ProjectSummaryOwner = {
  readonly id?: string;
  readonly name: string;
  readonly initials: string;
  readonly avatarUrl?: string;
};

export type ProjectSummaryRow = {
  readonly id: string;
  readonly code: string | null;
  readonly name: string;
  readonly completionPercentage: number | null;
  readonly childTaskCount: number | null;
  readonly priority: PriorityValue | null;
  readonly owner: ProjectSummaryOwner | null;
  readonly status?: ProjectStatus;
  readonly dueDateLabel: string | null;
  readonly dueDateMs: number | null;
  readonly updatedLabel: string;
  readonly updatedAtMs: number | null;
  readonly completionPopulationLabel?: string;
};

const DEFAULT_COMPLETION_POPULATION_LABEL = "child tasks";

export function projectCompletionPopulation(row: ProjectSummaryRow): string {
  return row.completionPopulationLabel ?? DEFAULT_COMPLETION_POPULATION_LABEL;
}

export function projectOwnerKey(owner: ProjectSummaryOwner): string {
  return owner.id ?? owner.name;
}

export function projectCompletionValue(row: ProjectSummaryRow): number | null {
  if (row.childTaskCount === 0) {
    return null;
  }
  return row.completionPercentage;
}

export function projectCompletionLabel(row: ProjectSummaryRow): string {
  const population = projectCompletionPopulation(row);
  if (row.childTaskCount === 0) {
    return `No ${population} yet`;
  }
  if (row.completionPercentage === null) {
    return `Progress over ${population} is not available`;
  }
  return `${Math.round(row.completionPercentage)}% of ${population} are Done`;
}

export function projectOwnerKeys(rows: readonly ProjectSummaryRow[]): string[] {
  return rows.flatMap((row) => (row.owner ? [projectOwnerKey(row.owner)] : []));
}
