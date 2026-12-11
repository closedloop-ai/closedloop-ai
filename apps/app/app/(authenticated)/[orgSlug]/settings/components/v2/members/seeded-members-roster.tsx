"use client";

import {
  isOrganizationRole,
  type OrganizationMemberSummary,
} from "@repo/api/src/types/organization-members";
import { OrganizationRole } from "@repo/api/src/types/organization-role";
import { TeamRole } from "@repo/api/src/types/teams";
import type { BasicUser } from "@repo/api/src/types/user";
import {
  MemberAvatarInfo,
  RoleSelect,
} from "@/app/(authenticated)/[orgSlug]/teams/components/member-row";

export function SeededMembersRoster({
  currentUserId,
  labelledBy,
  members,
}: Readonly<{
  currentUserId: string;
  labelledBy: string;
  members: readonly OrganizationMemberSummary[];
}>) {
  return (
    <ul aria-labelledby={labelledBy} className="space-y-2">
      {members.map((member) => {
        const role = isOrganizationRole(member.role)
          ? TEAM_ROLE_FOR[member.role]
          : null;
        return (
          <li
            className="flex items-center justify-between rounded-md border p-2"
            key={member.userId ?? member.identifier ?? member.role}
          >
            <MemberAvatarInfo
              isCurrentUser={member.userId === currentUserId}
              user={toBasicUser(member)}
            />
            {role ? (
              <RoleSelect disabled onValueChange={ignore} value={role} />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

const TEAM_ROLE_FOR: Readonly<Record<OrganizationRole, TeamRole>> = {
  [OrganizationRole.Owner]: TeamRole.Owner,
  [OrganizationRole.Admin]: TeamRole.Admin,
  [OrganizationRole.Member]: TeamRole.Member,
};

function toBasicUser(member: {
  userId: string | null;
  identifier: string | null;
  firstName: string | null;
  lastName: string | null;
  imageUrl: string | null;
}): BasicUser {
  return {
    id: member.userId ?? "",
    email: member.identifier ?? "",
    firstName: member.firstName,
    lastName: member.lastName,
    avatarUrl: member.imageUrl,
  };
}

function ignore(): void {}
