"use client";

import { AGENTS_NAV_FLAG_KEY } from "@repo/api/src/types/agents-nav-flag";
import { useSidebar } from "@repo/design-system/components/ui/sidebar";
import { cn } from "@repo/design-system/lib/utils";
import { Link } from "@repo/navigation/link";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { usePath } from "@repo/navigation/use-path";
import { MenuIcon } from "lucide-react";
import { useEffect, useState } from "react";
import { useFeatureFlagGate } from "../feature-flags/use-feature-flag-enabled";
import { resolveMobileNavDestinations } from "../lib/primary-nav-destinations";

export function MobileBottomNav() {
  const pathname = usePath();
  const buildOrgPath = useOrgPath();
  const { toggleSidebar } = useSidebar();

  const { enabled: agentsEnabled, isReady: agentsFlagReady } =
    useFeatureFlagGate(AGENTS_NAV_FLAG_KEY);

  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  if (!(mounted && agentsFlagReady)) {
    return null;
  }

  const flagState: Record<string, boolean> = {
    [AGENTS_NAV_FLAG_KEY]: agentsEnabled,
  };

  const visibleDestinations = resolveMobileNavDestinations(flagState);

  return (
    <nav
      aria-label="Primary"
      className="fixed inset-x-0 bottom-0 z-[var(--z-bottom-nav)] flex min-h-bottom-nav-height items-stretch border-t bg-sidebar pb-safe md:hidden"
    >
      {visibleDestinations.map((destination) => {
        const href = buildOrgPath(destination.path);
        const isActive = isBottomNavItemActive(pathname, href);
        return (
          <Link
            aria-current={isActive ? "page" : undefined}
            className={bottomNavItemClassName(isActive)}
            href={href}
            key={destination.title}
          >
            <destination.icon aria-hidden className="size-icon-md shrink-0" />
            <span className="truncate">{destination.title}</span>
          </Link>
        );
      })}
      <button
        className={bottomNavItemClassName(false)}
        onClick={toggleSidebar}
        type="button"
      >
        <MenuIcon aria-hidden className="size-icon-md shrink-0" />
        <span className="truncate">Menu</span>
      </button>
    </nav>
  );
}

function isBottomNavItemActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

function bottomNavItemClassName(isActive: boolean): string {
  return cn(
    "m-1 flex min-h-tap-min flex-1 flex-col items-center justify-center gap-1 rounded-md px-1 py-1.5 font-medium text-xs transition-colors",
    isActive
      ? "bg-sidebar-accent text-sidebar-accent-foreground"
      : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-sidebar-accent-foreground"
  );
}
