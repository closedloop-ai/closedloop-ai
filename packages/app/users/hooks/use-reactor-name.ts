"use client";

import { useMemo } from "react";
import {
  USER_SELF_LABEL,
  USER_UNKNOWN_LABEL,
} from "../../shared/components/comments/comment-control-labels";
import { getUserDisplayName } from "../../shared/lib/user-utils";
import { useCurrentUser, useOrganizationUsers } from "./use-users";

export function useReactorName(): ((userId: string) => string) | undefined {
  const { data: members } = useOrganizationUsers();
  const { data: viewer } = useCurrentUser();
  return useMemo(() => {
    if (!(members && viewer)) {
      return undefined;
    }
    const names = new Map(
      members.map((member) => [member.id, getUserDisplayName(member)])
    );
    return (userId: string) =>
      userId === viewer.id
        ? USER_SELF_LABEL
        : (names.get(userId) ?? USER_UNKNOWN_LABEL);
  }, [members, viewer]);
}
