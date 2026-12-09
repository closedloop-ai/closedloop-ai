"use client";

import {
  SidebarFooter,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuItem,
} from "@repo/design-system/components/ui/sidebar";
import type { ReactNode } from "react";
import { WorkspaceHeader } from "./workspace-header";

type SidebarChromeProps = {
  readonly children: ReactNode;
  readonly envBadge: string | null;
  readonly footerLead?: ReactNode;
  readonly header: ReactNode;
  readonly footerEntries: ReactNode;
};

export function SidebarChrome({
  children,
  envBadge,
  footerLead = null,
  header,
  footerEntries,
}: SidebarChromeProps) {
  return (
    <>
      {header}
      {children}
      <SidebarFooter>
        {footerLead}
        <SidebarMenu>
          <SidebarEnvBadge envBadge={envBadge} />
          {footerEntries}
        </SidebarMenu>
      </SidebarFooter>
    </>
  );
}

function SidebarEnvBadge({ envBadge }: { readonly envBadge: string | null }) {
  if (!envBadge) {
    return null;
  }
  return (
    <SidebarMenuItem data-testid={SIDEBAR_ENV_BADGE_TEST_ID}>
      <div className="w-full rounded border border-warning/30 bg-warning/12 px-2 py-1.5">
        <div className="mb-0.5 flex items-center gap-1.5">
          <span className="size-1.5 shrink-0 animate-pulse rounded-full bg-warning" />
          <span className="font-bold font-mono text-[9px] text-warning-foreground uppercase tracking-wider">
            local
          </span>
        </div>
        <p
          className="truncate font-mono text-[9px] text-warning-foreground/60 leading-tight"
          title={envBadge}
        >
          {envBadge}
        </p>
      </div>
    </SidebarMenuItem>
  );
}

export function WorkspaceSidebarHeader() {
  return (
    <SidebarHeader className="pb-0">
      <SidebarMenu>
        <SidebarMenuItem>
          <WorkspaceHeader />
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarHeader>
  );
}

const SIDEBAR_ENV_BADGE_TEST_ID = "sidebar-env-badge";
