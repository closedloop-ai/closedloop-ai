import { ApiError } from "../../shared/api/api-error";

export const ORGANIZATION_SLUG_CONFLICT_MESSAGE =
  "This organization URL is already taken";

export function isOrganizationSlugConflict(error: unknown): boolean {
  return error instanceof ApiError && error.status === HTTP_CONFLICT;
}

const HTTP_CONFLICT = 409;
