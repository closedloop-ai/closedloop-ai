"use client";

import { useInboxFreshness } from "@repo/app/inbox/hooks/use-inbox-freshness";
import { useInboxUnreadCount } from "@repo/app/inbox/hooks/use-inbox-unread-count";
import { SidebarCountBadge } from "@repo/design-system/components/ui/sidebar-count-badge";

export function InboxBadge() {
  useInboxFreshness();
  const { data: count } = useInboxUnreadCount();
  return count ? <SidebarCountBadge count={count} /> : null;
}
