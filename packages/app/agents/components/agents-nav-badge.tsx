"use client";

import { SidebarCountBadge } from "@repo/design-system/components/ui/sidebar-count-badge";
import { resolveNavigationBadgeCount } from "../../shell/v2/lib/navigation-section-model";
import { useAgentsNavActivity } from "../hooks/use-agents-nav-activity";
import { AGENTS_NAV_BADGE_MAX } from "../lib/agents-nav-count";

type AgentsNavBadgeProps = Readonly<{
  isActive: boolean;
}>;

export function AgentsNavBadge({ isActive }: AgentsNavBadgeProps) {
  const { count, label } = useAgentsNavActivity({ isActive });
  const badgeCount = resolveNavigationBadgeCount(count);

  if (isActive || badgeCount === null) {
    return null;
  }

  return (
    <SidebarCountBadge
      count={badgeCount}
      label={label}
      max={AGENTS_NAV_BADGE_MAX}
    />
  );
}
