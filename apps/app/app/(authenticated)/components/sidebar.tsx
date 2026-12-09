"use client";

import { INSIGHTS_FEATURE_FLAG_KEY } from "@repo/api/src/types/insights";
import { OnboardingHost } from "@repo/api/src/types/onboarding-phase";
import { SIDEBAR_SEARCH_FIRST_FLAG_KEY } from "@repo/api/src/types/sidebar-search-first-flag";
import { AgentsNavBadge } from "@repo/app/agents/components/agents-nav-badge";
import {
  DocumentDetailSection,
  documentDetailSection,
  documentDetailSlugFromPath,
  issueDetailPathInIssuesSection,
} from "@repo/app/issues/lib/issues-v2-navigation";
import { GuidedGettingStartedCard } from "@repo/app/onboarding/components/guided-getting-started-card";
import { DevModeSidebarItem } from "@repo/app/shared/feature-flags/dev-mode/dev-mode-sidebar-item";
import { FeatureFlagged } from "@repo/app/shared/feature-flags/feature-flagged";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { useIsMounted } from "@repo/app/shared/hooks/use-is-mounted";
import { useScrollFade } from "@repo/app/shared/hooks/use-scroll-fade";
import {
  AGENTS_NAV_FEATURE_FLAG_KEY,
  LOST_WORK_NAV_FEATURE_FLAG_KEY,
  TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY,
  TOKENOPS_WASTE_NAV_FEATURE_FLAG_KEY,
  YOUR_TEAMS_NAV_FEATURE_FLAG_KEY,
} from "@repo/app/shared/lib/feature-flags";
import { sidebarSelectionPath } from "@repo/app/shared/lib/nav-project-origin";
import {
  AGENTS_NAV_PATH,
  INBOX_NAV_PATH,
  PRIMARY_NAV_DESTINATIONS,
  type PrimaryNavDestination,
  PrimaryNavGroup,
} from "@repo/app/shared/lib/primary-nav-destinations";
import { isAdminRole } from "@repo/app/shared/lib/role-utils";
import { useRetiredMetricCardSnapshotCleanup } from "@repo/app/shared/query/retired-metric-card-snapshot-cleanup";
import { useOrganization } from "@repo/auth/client";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarMenu,
  SidebarNavLinkItem,
  SidebarSeparator,
} from "@repo/design-system/components/ui/sidebar";
import { SidebarCollapsibleSection } from "@repo/design-system/components/ui/sidebar-collapsible-section";
import { cn } from "@repo/design-system/lib/utils";
import { usePath } from "@repo/navigation/use-path";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import type { LucideIcon } from "lucide-react";
import { BarChart3, Coins, Landmark, TimerOff } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { useClearQueryCacheOnOrgChange } from "@/hooks/use-clear-query-cache-on-org-change";
import { useNavOrgSlug } from "@/hooks/use-org-slug";
import { WebGuidedOnboardingDialogHost } from "./guided-onboarding-dialog-host";
import { InboxBadge } from "./inbox-badge";
import { Search } from "./search";
import { ShellInset } from "./shell-inset";
import { SidebarChrome, WorkspaceSidebarHeader } from "./sidebar-chrome";
import { SidebarTeams } from "./sidebar-teams";
import {
  useLabsMenuVisible,
  useLabsNavMoveVisible,
} from "./use-labs-nav-move-visible";

type GlobalSidebarProperties = {
  readonly children: ReactNode;
  readonly envBadge?: string | null;
};

type NavItem = {
  title: string;
  url: string;
  icon: LucideIcon;
  disabled: boolean;
  featureFlag?: string;
  adminOnly?: boolean;
  path?: string;
};

const ArtifactNavFlag = {
  Agents: AGENTS_NAV_FEATURE_FLAG_KEY,
} as const;

function primaryDestinationToNavItem(
  orgSlug: string,
  destination: PrimaryNavDestination
): NavItem {
  return {
    title: destination.title,
    url: `/${orgSlug}${destination.path}`,
    path: destination.path,
    icon: destination.icon,
    disabled: !orgSlug,
    featureFlag: destination.featureFlag,
  };
}

function buildNavData(orgSlug: string) {
  const inGroup = (group: PrimaryNavGroup): NavItem[] =>
    PRIMARY_NAV_DESTINATIONS.filter(
      (destination) => destination.group === group
    ).map((destination) => primaryDestinationToNavItem(orgSlug, destination));

  const labsNative: NavItem[] = [
    {
      title: "Insights",
      url: `/${orgSlug}/insights`,
      icon: BarChart3,
      disabled: !orgSlug,
      featureFlag: INSIGHTS_FEATURE_FLAG_KEY,
    },
    {
      title: "Lost work",
      url: `/${orgSlug}/insights/lost-work`,
      icon: TimerOff,
      disabled: !orgSlug,
      featureFlag: LOST_WORK_NAV_FEATURE_FLAG_KEY,
    },
    {
      title: "TokenOps waste",
      url: `/${orgSlug}/insights/tokenops-waste`,
      icon: Coins,
      disabled: !orgSlug,
      featureFlag: TOKENOPS_WASTE_NAV_FEATURE_FLAG_KEY,
    },
    {
      title: "Token capitalization",
      url: `/${orgSlug}/insights/token-capitalization`,
      icon: Landmark,
      disabled: !orgSlug,
      featureFlag: TOKEN_CAPITALIZATION_FEATURE_FLAG_KEY,
    },
  ];

  return {
    topLevel: inGroup(PrimaryNavGroup.TopLevel),
    artifacts: inGroup(PrimaryNavGroup.Artifact),
    labs: labsNative,
  };
}

function isNavItemActive(pathname: string, url: string): boolean {
  return pathname === url || (url !== "/" && pathname.startsWith(`${url}/`));
}

export function GlobalSidebar({
  children,
  envBadge = null,
}: GlobalSidebarProperties) {
  const path = usePath();
  const documentSection = documentDetailSection(
    documentDetailSlugFromPath(path)
  );
  const orgSlug = useNavOrgSlug();
  const pathname = sidebarSelectionPath(
    documentSection === DocumentDetailSection.Issues
      ? issueDetailPathInIssuesSection(path)
      : path,
    useSearchParamsValue(),
    (teamId) => (orgSlug ? `/${orgSlug}/teams/${teamId}/projects` : null)
  );
  const { organization, membership } = useOrganization();
  const isAdmin = isAdminRole(membership?.role);
  const searchFirst = useFeatureFlagEnabled(SIDEBAR_SEARCH_FIRST_FLAG_KEY);
  const labsOwnsControls = useLabsNavMoveVisible();
  const labsMenuVisible = useLabsMenuVisible();
  const shape = labsOwnsControls
    ? LABS_MOVED_SIDEBAR_SHAPE
    : CURRENT_SIDEBAR_SHAPE;
  const data = buildNavData(orgSlug);
  const labsItems = data.labs.filter((item) => !item.adminOnly || isAdmin);
  const devModeFooterEntry = labsMenuVisible ? null : <DevModeSidebarItem />;
  const { ref: scrollRef, showTopFade, showBottomFade } = useScrollFade();

  useClearQueryCacheOnOrgChange(organization?.id);
  useRetiredMetricCardSnapshotCleanup();

  const nav = (
    <>
      {searchFirst ? <Search /> : shape.searchAboveNav}
      <div className="relative flex min-h-0 flex-1 flex-col">
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-x-0 top-0 z-10 h-4 bg-gradient-to-b from-sidebar to-transparent transition-opacity duration-200",
            showTopFade ? "opacity-100" : "opacity-0"
          )}
        />
        <SidebarContent
          className="scrollbar-overlay gap-1 pt-2"
          ref={scrollRef}
        >
          <SidebarGroup className="p-1">
            <SidebarMenu className="gap-0">
              {data.topLevel.map((item) =>
                maybeFeatureFlagged(
                  item,
                  <NavLinkRow
                    item={item}
                    key={item.title}
                    pathname={pathname ?? ""}
                  />
                )
              )}
            </SidebarMenu>
          </SidebarGroup>

          <ArtifactsNavSection
            isAdmin={isAdmin}
            items={data.artifacts}
            pathname={pathname ?? ""}
          />

          <YourTeamsNavSection />

          <LabsNavSection
            items={labsItems}
            leading={searchFirst ? null : shape.searchInLabs}
            pathname={pathname ?? ""}
            persistenceKey={shape.labsPersistenceKey}
          >
            {labsOwnsControls ? <LabsControls /> : null}
          </LabsNavSection>
        </SidebarContent>
        <div
          aria-hidden
          className={cn(
            "pointer-events-none absolute inset-x-0 bottom-0 z-10 h-6 bg-gradient-to-t from-sidebar to-transparent transition-opacity duration-200",
            showBottomFade ? "opacity-100" : "opacity-0"
          )}
        />
      </div>
    </>
  );
  const gettingStartedCard = (
    <GuidedGettingStartedCard
      analysisStarted={false}
      host={OnboardingHost.Web}
    />
  );

  return (
    <>
      <WebGuidedOnboardingDialogHost />
      <Sidebar variant="inset">
        <SidebarChrome
          envBadge={envBadge}
          footerEntries={devModeFooterEntry}
          footerLead={gettingStartedCard}
          header={<WorkspaceSidebarHeader />}
        >
          {nav}
        </SidebarChrome>
      </Sidebar>
      <ShellInset>{children}</ShellInset>
    </>
  );
}

function maybeFeatureFlagged(item: NavItem, children: ReactNode): ReactNode {
  if (item.featureFlag) {
    return (
      <FeatureFlagged flag={item.featureFlag} key={item.title}>
        {children}
      </FeatureFlagged>
    );
  }
  return children;
}

function navItemTrailing(item: NavItem, isActive: boolean): ReactNode {
  if (item.path === INBOX_NAV_PATH) {
    return <InboxBadge />;
  }
  if (item.path === AGENTS_NAV_PATH) {
    return <AgentsNavBadge isActive={isActive} />;
  }
  return undefined;
}

function NavLinkRow({ item, pathname }: { item: NavItem; pathname: string }) {
  const isActive = !item.disabled && isNavItemActive(pathname, item.url);
  return (
    <SidebarNavLinkItem
      className="text-sm"
      disabled={item.disabled}
      href={item.disabled ? undefined : item.url}
      icon={<item.icon />}
      isActive={isActive}
      title={item.title}
      tooltip={item.title}
      trailing={navItemTrailing(item, isActive)}
    />
  );
}

function ArtifactsNavSection({
  items,
  pathname,
  isAdmin,
}: {
  items: NavItem[];
  pathname: string;
  isAdmin: boolean;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const agentsEnabled = useFeatureFlagEnabled(ArtifactNavFlag.Agents);

  if (!mounted) {
    return null;
  }

  const enabledByFlag: Record<string, boolean> = {
    [ArtifactNavFlag.Agents]: agentsEnabled,
  };

  const visibleItems = items.filter((item) => {
    if (item.adminOnly && !isAdmin) {
      return false;
    }
    return item.featureFlag === undefined || enabledByFlag[item.featureFlag];
  });

  if (visibleItems.length === 0) {
    return null;
  }

  return (
    <SidebarCollapsibleSection title="Artifacts">
      <SidebarMenu className="gap-0">
        {visibleItems.map((item) => (
          <NavLinkRow item={item} key={item.title} pathname={pathname} />
        ))}
      </SidebarMenu>
    </SidebarCollapsibleSection>
  );
}

export const LABS_NAV_SECTION_STORAGE_KEY = "closedloop.app.sidebar.labs.open";

export const LABS_MOVED_NAV_SECTION_STORAGE_KEY =
  "closedloop.app.sidebar.labs-moved.open";

function LabsNavSection({
  items,
  pathname,
  persistenceKey,
  leading,
  children,
}: {
  items: NavItem[];
  pathname: string;
  persistenceKey: string;
  leading?: ReactNode;
  children?: ReactNode;
}) {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
  }, []);

  const labsMenuVisible = useLabsMenuVisible();

  if (!(mounted && labsMenuVisible)) {
    return null;
  }

  return (
    <SidebarCollapsibleSection persistenceKey={persistenceKey} title="Labs">
      {leading}
      <SidebarMenu className="gap-0">
        {items.map((item) =>
          maybeFeatureFlagged(
            item,
            <NavLinkRow item={item} key={item.title} pathname={pathname} />
          )
        )}
      </SidebarMenu>
      {children}
    </SidebarCollapsibleSection>
  );
}

const CURRENT_SIDEBAR_SHAPE = {
  labsPersistenceKey: LABS_NAV_SECTION_STORAGE_KEY,
  searchAboveNav: <Search />,
  searchInLabs: null,
} as const;

const LABS_MOVED_SIDEBAR_SHAPE = {
  labsPersistenceKey: LABS_MOVED_NAV_SECTION_STORAGE_KEY,
  searchAboveNav: null,
  searchInLabs: <Search />,
} as const;

function LabsControls() {
  return (
    <>
      <SidebarSeparator className="my-1" />
      <SidebarMenu className="gap-0">
        <DevModeSidebarItem />
      </SidebarMenu>
    </>
  );
}

function YourTeamsNavSection() {
  const mounted = useIsMounted();
  const enabled = useFeatureFlagEnabled(YOUR_TEAMS_NAV_FEATURE_FLAG_KEY);
  return mounted && enabled ? <SidebarTeams /> : null;
}
