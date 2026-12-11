import "server-only";

import {
  type OrganizationMembersPage,
  OrganizationMembersSource,
} from "@repo/api/src/types/organization-members";
import { Result } from "@repo/api/src/types/result";
import {
  type ClerkOrganizationMembership,
  type ClerkPage,
  clerkService,
} from "@/lib/auth/clerk-service";
import { listSeededRoster } from "@/lib/auth/seeded-roster";
import { isSeededVibeEnvironmentRuntime } from "@/lib/seeded-vibe-environment";
import {
  type ClerkOperationFailure,
  toClerkOperationFailure,
} from "../clerk-error-mapping";
import { toOrganizationMemberSummary } from "../clerk-organization-mappers";
import {
  ClerkTimestampResource,
  logClerkTimestampGaps,
} from "../clerk-timestamp-gap-log";

export const organizationMembersService = {
  async listMembers(params: {
    clerkOrgId: string;
    limit: number;
    offset: number;
  }): Promise<Result<OrganizationMembersPage, ClerkOperationFailure>> {
    if (await isSeededVibeEnvironmentRuntime()) {
      return Result.ok(
        toMembersPage(
          await seededRosterPage(params),
          params.offset,
          OrganizationMembersSource.Seeded
        )
      );
    }
    try {
      const page = await clerkService.listOrganizationMemberships({
        organizationId: params.clerkOrgId,
        limit: params.limit,
        offset: params.offset,
      });

      const result = toMembersPage(
        page,
        params.offset,
        OrganizationMembersSource.Clerk
      );

      logClerkTimestampGaps({
        clerkOrgId: params.clerkOrgId,
        resource: ClerkTimestampResource.Memberships,
        affectedRowIds: page.data
          .filter((_, index) => result.members[index].createdAt === null)
          .map((membership) => membership.id),
      });

      return Result.ok(result);
    } catch (error) {
      return Result.err(toClerkOperationFailure(error));
    }
  },
};

async function seededRosterPage(params: {
  clerkOrgId: string;
  limit: number;
  offset: number;
}): Promise<ClerkPage<ClerkOrganizationMembership>> {
  const all = await listSeededRoster({ clerkOrgId: params.clerkOrgId });
  return {
    data: all.slice(params.offset, params.offset + params.limit),
    totalCount: all.length,
  };
}

function toMembersPage(
  page: ClerkPage<ClerkOrganizationMembership>,
  offset: number,
  source: OrganizationMembersSource
): OrganizationMembersPage {
  const members = page.data.map(toOrganizationMemberSummary);
  return {
    members,
    total: page.totalCount,
    hasMore: offset + members.length < page.totalCount,
    source,
  };
}
