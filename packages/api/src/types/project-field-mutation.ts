import type { JsonObject } from "./common.ts";
import { Status } from "./result.ts";

export const ProjectFieldMutationErrorCode = {
  StaleName: "stale_project_name",
  StaleDescription: "stale_project_description",
} as const;
export type ProjectFieldMutationErrorCode =
  (typeof ProjectFieldMutationErrorCode)[keyof typeof ProjectFieldMutationErrorCode];

export type ProjectStaleName = JsonObject & {
  projectId: string;
  currentName: string;
  expectedName: string;
};

export type ProjectStaleDescription = JsonObject & {
  projectId: string;
  currentDescription: string;
  expectedDescription: string;
};

export type ProjectFieldMutationErrorDetails = JsonObject & {
  staleNames?: ProjectStaleName[];
  staleDescriptions?: ProjectStaleDescription[];
};

export type ProjectFieldMutationError = {
  status: typeof Status.Conflict;
  code: ProjectFieldMutationErrorCode;
  message: string;
  details: ProjectFieldMutationErrorDetails;
};

export function staleProjectNameConflict(
  staleName: ProjectStaleName
): ProjectFieldMutationError {
  return {
    status: Status.Conflict,
    code: ProjectFieldMutationErrorCode.StaleName,
    message: "One or more projects changed before the name update",
    details: { staleNames: [staleName] },
  };
}

export function staleProjectDescriptionConflict(
  staleDescription: ProjectStaleDescription
): ProjectFieldMutationError {
  return {
    status: Status.Conflict,
    code: ProjectFieldMutationErrorCode.StaleDescription,
    message: "One or more projects changed before the description update",
    details: { staleDescriptions: [staleDescription] },
  };
}
