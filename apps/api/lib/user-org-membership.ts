import type { BasicUser } from "@repo/api/src/types/user";
import type { Prisma } from "@repo/database";
import { basicUserSelect } from "@/lib/db-utils";
import { createThrottledMonitoredEvent } from "@/lib/observability/throttled-monitored-event";

export const USER_NOT_IN_ORGANIZATION_MESSAGE =
  "Invalid user ID: user not found in this organization";

export async function isUserInOrganization(
  client: Pick<Prisma.TransactionClient, "user">,
  userId: string,
  organizationId: string
): Promise<boolean> {
  const user = await client.user.findFirst({
    where: { id: userId, organizationId },
    select: { id: true },
  });
  return user !== null;
}

export const orgCheckedUserSelect = {
  select: { ...basicUserSelect.select, organizationId: true },
} as const;

export const PROJECT_ASSIGNEE_CROSS_ORG_EVENT =
  "project_assignee_cross_org_read";

const crossOrgAssigneeEvent = createThrottledMonitoredEvent();

export const projectAssigneeCrossOrgThrottle = crossOrgAssigneeEvent.throttle;

export function projectAssigneeInOrganization(
  project: { id: string; organizationId: string },
  assignee: (BasicUser & { organizationId: string }) | null
): BasicUser | null {
  if (!assignee) {
    return null;
  }
  const { organizationId, ...user } = assignee;
  if (organizationId === project.organizationId) {
    return user;
  }
  crossOrgAssigneeEvent.report(
    `${project.organizationId}:${project.id}`,
    {
      event: PROJECT_ASSIGNEE_CROSS_ORG_EVENT,
      payload: {
        organizationId: project.organizationId,
        projectId: project.id,
      },
    },
    {}
  );
  return null;
}
