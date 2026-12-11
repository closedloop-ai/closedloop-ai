"use client";

import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { useMemo } from "react";
import { getUserNamePart } from "../../shared/lib/user-utils";
import { useOrganizationUsers } from "../../users/hooks/use-users";
import type { SessionOwnerNameResolver } from "../lib/session-active-filter-chips";

export function useSessionOwnerNameResolver({
  usage,
  selectedUserIds,
  scopeUserId,
}: {
  usage: AgentSessionUsageSummary | undefined;
  selectedUserIds: readonly string[];
  scopeUserId?: string | null;
}): SessionOwnerNameResolver | undefined {
  const hasUnresolvedOwner = useMemo(() => {
    const namedInWindow = new Set(
      (usage?.byUser ?? []).map((entry) => entry.userId)
    );
    const onScreen = scopeUserId
      ? [...selectedUserIds, scopeUserId]
      : selectedUserIds;
    return onScreen.some((userId) => !namedInWindow.has(userId));
  }, [usage, selectedUserIds, scopeUserId]);

  const { data: orgUsers } = useOrganizationUsers({
    enabled: hasUnresolvedOwner,
  });

  return useMemo(() => {
    if (!orgUsers) {
      return;
    }
    const nameById = new Map<string, string>();
    for (const user of orgUsers) {
      const name = getUserNamePart(user).trim() || user.email;
      if (name) {
        nameById.set(user.id, name);
      }
    }
    return (userId: string) => nameById.get(userId);
  }, [orgUsers]);
}
