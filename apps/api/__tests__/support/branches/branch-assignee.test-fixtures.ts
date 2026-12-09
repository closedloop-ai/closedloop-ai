import { organizationId } from "./branch-read-service.test-helpers";

export function makeBranchAssignee(
  userId: string,
  overrides: {
    firstName?: string | null;
    lastName?: string | null;
    organizationId?: string;
  } = {}
) {
  return {
    id: userId,
    email: `${userId}@example.com`,
    firstName: overrides.firstName ?? null,
    lastName: overrides.lastName ?? null,
    avatarUrl: null,
    organizationId: overrides.organizationId ?? organizationId,
  };
}
