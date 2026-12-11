import type { User } from "@repo/api/src/types/user";
import {
  getInitials,
  transformApiUserToSelectUser,
} from "../../shared/lib/user-utils";
import type {
  OnboardingMemberPreview,
  OnboardingOrganizationMembers,
} from "../components/guided-onboarding-data";

export const ONBOARDING_MEMBER_PREVIEW_LIMIT = 3;

export type OnboardingRosterRead =
  | { status: "unresolved" }
  | { status: "resolved"; users: readonly User[] };

export function foldOnboardingOrganizationMembers(
  read: OnboardingRosterRead,
  currentUserId: string | null
): OnboardingOrganizationMembers {
  if (read.status === "unresolved") {
    return { status: "unknown" };
  }
  if (read.users.length === 0 || currentUserId === null) {
    return { status: "unknown" };
  }
  const others = read.users.filter((user) => user.id !== currentUserId);

  return {
    status: "known",
    count: others.length,
    preview: toPreview(others),
  };
}

function toPreview(users: readonly User[]): readonly OnboardingMemberPreview[] {
  return [...users]
    .sort(byOldestFirst)
    .slice(0, ONBOARDING_MEMBER_PREVIEW_LIMIT)
    .map((user) => {
      const { id, name, initials, avatarUrl } =
        transformApiUserToSelectUser(user);
      return {
        id,
        avatarUrl,
        name,
        initials: initials || getInitials(name),
      };
    });
}

function byOldestFirst(a: User, b: User): number {
  return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
}
