import { UNASSIGNED_ASSIGNEE_LABEL as SHARED_UNASSIGNED_LABEL } from "@repo/api/src/types/user";
import { mentionMatchDisplayName } from "@repo/collaboration/shared/mention-matching";
import type { User } from "@repo/design-system/components/ui/user-select-popover";

export function getUserNamePart(user: {
  firstName: string | null;
  lastName: string | null;
}): string {
  return [user.firstName, user.lastName].filter(Boolean).join(" ");
}

export function getUserDisplayName(user: {
  firstName: string | null;
  lastName: string | null;
  email?: string;
}): string {
  return (
    mentionMatchDisplayName({ ...user, email: user.email ?? "" }) ||
    "Unknown user"
  );
}

export function getUserInitials(
  firstName: string | null,
  lastName: string | null
): string {
  return (firstName?.charAt(0) || lastName?.charAt(0) || "").toUpperCase();
}

export function getInitials(name: string): string {
  const first = Array.from(name.trim())[0];
  return first ? first.toUpperCase() : "";
}

type ComparableAssignee = {
  firstName: string | null;
  lastName: string | null;
  email?: string;
};

export function compareAssigneeNames(
  a: ComparableAssignee | null | undefined,
  b: ComparableAssignee | null | undefined
): number {
  if (!(a || b)) {
    return 0;
  }
  if (!a) {
    return 1;
  }
  if (!b) {
    return -1;
  }
  return getUserDisplayName(a).localeCompare(getUserDisplayName(b));
}

export function transformApiUserToSelectUser(user: {
  id: string;
  firstName: string | null;
  lastName: string | null;
  email?: string;
  avatarUrl?: string | null;
}): User {
  return {
    id: user.id,
    name: getUserDisplayName(user),
    email: user.email,
    avatarUrl: user.avatarUrl ?? undefined,
    initials: getUserInitials(user.firstName, user.lastName),
  };
}

/**
 * ISS-7746: also the assignee avatar's accessible name, so the label a sighted
 * user reads and what a screen reader speaks cannot diverge. ISS-10249: the one
 * domain-side source, now kept in `@repo/api` so the sort key shares it.
 */
export const UNASSIGNED_ASSIGNEE_LABEL = SHARED_UNASSIGNED_LABEL;
