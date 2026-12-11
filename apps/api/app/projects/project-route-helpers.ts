import {
  type ProjectStatus,
  ProjectStatus as ProjectStatusValues,
} from "@repo/api/src/types/project";

export function parseProjectStatuses(
  value?: string
): ProjectStatus[] | undefined {
  if (value === undefined) {
    return undefined;
  }

  const allowedValues = new Set(
    Object.values(ProjectStatusValues) as ProjectStatus[]
  );
  const values = value
    .split(",")
    .map((part) => part.trim())
    .filter((v): v is ProjectStatus => allowedValues.has(v as ProjectStatus));

  return values.length > 0 ? [...new Set(values)] : undefined;
}
