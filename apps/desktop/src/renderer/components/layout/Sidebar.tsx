import {
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuItem,
  SidebarNavLinkItem,
  Sidebar as SidebarRoot,
} from "@closedloop-ai/design-system/components/ui/sidebar";
import { SidebarCollapsibleSection } from "@closedloop-ai/design-system/components/ui/sidebar-collapsible-section";
import { SIDEBAR_SEARCH_FIRST_FLAG_KEY } from "@repo/api/src/types/sidebar-search-first-flag";
import { AgentsNavBadge } from "@repo/app/agents/components/agents-nav-badge";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { YOUR_TEAMS_NAV_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import type { ReactNode } from "react";
import {
  type NavEntry,
  NavSection,
  navItemsForSection,
} from "../../navigation/nav-config";
import { hrefForNavId, NavId } from "../../navigation/route-table";
import { DesktopGuidedOnboardingDialogHost } from "../onboarding/desktop-guided-onboarding-dialog-host";
import { DesktopSidebarTeams } from "../teams/desktop-sidebar-teams";
import { DESKTOP_LABS_NAV_SECTION_STORAGE_KEY } from "./sidebar-persistence";
import {
  DesktopSidebarFooterItems,
  SidebarMacDragStrip,
  useDesktopFooterKeepsInvite,
  useDesktopSidebarSearch,
} from "./sidebar-shared-items";
import { WorkspaceHeader } from "./workspace-header";

type SidebarProps = {
  activeNav: NavId | null;

  hiddenNavIds?: readonly NavId[];
};

export function Sidebar({ activeNav, hiddenNavIds }: SidebarProps) {
  const searchFirst = useFeatureFlagEnabled(SIDEBAR_SEARCH_FIRST_FLAG_KEY);
  const searchControl = useDesktopSidebarSearch();
  const footerKeepsInvite = useDesktopFooterKeepsInvite();
  const isHidden = (entry: NavEntry) =>
    hiddenNavIds?.includes(entry.id) ?? false;
  const visible = (section: Parameters<typeof navItemsForSection>[0]) =>
    navItemsForSection(section).filter((entry) => !isHidden(entry));

  const mainItems = visible(NavSection.Main);
  const artifactItems = visible(NavSection.Artifacts);
  const labsItems = visible(NavSection.Labs);

  return (
    <>
      <DesktopGuidedOnboardingDialogHost />
      <SidebarRoot collapsible="offcanvas" variant="inset">
        <SidebarMacDragStrip />
        {}
        <WorkspaceSidebarHeader />
        {searchFirst ? searchControl : null}
        <SidebarContent className="gap-1 pt-2">
          {mainItems.length > 0 && (
            <SidebarGroup className="px-0 py-1">
              <NavSectionMenu activeNav={activeNav} items={mainItems} />
            </SidebarGroup>
          )}

          {artifactItems.length > 0 && (
            <SidebarCollapsibleSection className="px-0 py-1" title="Artifacts">
              <NavSectionMenu activeNav={activeNav} items={artifactItems} />
            </SidebarCollapsibleSection>
          )}

          <YourTeamsNavSection />

          <LabsNavSection
            activeNav={activeNav}
            items={labsItems}
            leading={searchFirst ? null : searchControl}
          />
        </SidebarContent>
        {}
        <SidebarFooter
          className={`px-0 pt-1 ${footerKeepsInvite ? "pb-0" : "pb-1"}`}
        >
          <DesktopSidebarFooterItems />
        </SidebarFooter>
      </SidebarRoot>
    </>
  );
}

/**
 * The workspace header (ISS-8370 D7): the workspace menu at the top of
 * navigation.
 */
function WorkspaceSidebarHeader() {
  return (
    <SidebarHeader className="px-0 pt-1 pb-0">
      <SidebarMenu>
        <SidebarMenuItem>
          <WorkspaceHeader />
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarHeader>
  );
}

function NavSectionMenu({
  items,
  activeNav,
}: {
  items: NavEntry[];
  activeNav: NavId | null;
}) {
  return (
    <SidebarMenu className="gap-0">
      {items.map((item) => {
        const isActive = activeNav === item.id;
        return (
          <SidebarNavLinkItem
            className="text-sm"
            href={hrefForNavId(item.id)}
            icon={<item.icon />}
            isActive={isActive}
            key={item.id}
            title={item.label}
            tooltip={item.label}
            trailing={
              item.id === NavId.Agents ? (
                <AgentsNavBadge isActive={isActive} />
              ) : undefined
            }
          />
        );
      })}
    </SidebarMenu>
  );
}

function LabsNavSection({
  items,
  activeNav,
  leading,
}: {
  items: NavEntry[];
  activeNav: NavId | null;
  leading?: ReactNode;
}) {
  if (items.length === 0) {
    return null;
  }
  return (
    <SidebarCollapsibleSection
      className="px-0 py-1"
      defaultOpen={false}
      persistenceKey={DESKTOP_LABS_NAV_SECTION_STORAGE_KEY}
      title="Labs"
    >
      {leading}
      <NavSectionMenu activeNav={activeNav} items={items} />
    </SidebarCollapsibleSection>
  );
}

function YourTeamsNavSection() {
  const enabled = useFeatureFlagEnabled(YOUR_TEAMS_NAV_FEATURE_FLAG_KEY);
  return enabled ? <DesktopSidebarTeams /> : null;
}
