import { SessionsRecoveryAction } from "@repo/app/agents/components/sessions/sessions-recovery-action";
import type { ReactNode } from "react";
import { hrefForNavId, NavId } from "../../navigation/route-table";

export function renderSessionsRecoveryAction(
  onClearFilters: () => void
): ReactNode {
  return (
    <SessionsRecoveryAction
      href={hrefForNavId(NavId.Sessions)}
      onClearFilters={onClearFilters}
    />
  );
}
