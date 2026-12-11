import type { GenericArtifact } from "../../../shared/components/generic-artifact-surface/preview/fixtures";
import type { ArtifactAssignment } from "./my-artifacts-design-fixtures";

export function isNewAssignment(
  assignment: ArtifactAssignment | undefined
): boolean {
  return Boolean(assignment && !assignment.selfCreated && !assignment.seen);
}

export function countNewAssignments(
  artifacts: readonly GenericArtifact[],
  assignments: Readonly<Record<string, ArtifactAssignment>>
): number {
  return new Set(
    artifacts
      .filter((artifact) => isNewAssignment(assignments[artifact.id]))
      .map((artifact) => artifact.id)
  ).size;
}

export function compareAssignedOn(
  left: ArtifactAssignment | undefined,
  right: ArtifactAssignment | undefined,
  direction: "asc" | "desc"
): number {
  const leftTime = assignedTime(left);
  const rightTime = assignedTime(right);
  if (leftTime === null || rightTime === null) {
    if (leftTime === rightTime) {
      return 0;
    }
    return leftTime === null ? 1 : -1;
  }
  return direction === "asc" ? leftTime - rightTime : rightTime - leftTime;
}

export function sortByAssignedOn(
  artifacts: readonly GenericArtifact[],
  assignments: Readonly<Record<string, ArtifactAssignment>>
): GenericArtifact[] {
  return [...artifacts].sort(
    (left, right) =>
      compareAssignedOn(assignments[left.id], assignments[right.id], "desc") ||
      left.id.localeCompare(right.id)
  );
}

function assignedTime(assignment: ArtifactAssignment | undefined) {
  if (!assignment?.assignedOn) {
    return null;
  }
  const time = Date.parse(assignment.assignedOn);
  return Number.isNaN(time) ? null : time;
}
