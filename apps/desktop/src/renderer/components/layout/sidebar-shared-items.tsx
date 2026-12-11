import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@closedloop-ai/design-system/components/ui/sidebar";
import { GuidedGettingStartedCard } from "@repo/app/onboarding/components/guided-getting-started-card";
import { InviteTeamDialog } from "@repo/app/organizations/components/invite-team-dialog";
import { SessionLimitsNav } from "@repo/app/session-limits/components/session-limits-nav";
import { SessionLimitsStatus } from "@repo/app/session-limits/types";
import { SidebarSearchForm } from "@repo/app/shared/components/sidebar-search-form";
import { DevModeSidebarItem } from "@repo/app/shared/feature-flags/dev-mode/dev-mode-sidebar-item";
import { useFeatureFlagEnabled } from "@repo/app/shared/feature-flags/use-feature-flag-enabled";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { UserPlusIcon } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { DESKTOP_SUBSCRIPTION_SESSION_LIMITS_FEATURE_FLAG_KEY } from "../../../shared/feature-flags-labs-detail";
import { DESKTOP_SIDEBAR_INVITE_LABEL } from "../../../shared/invite-copy";
import { useSessionLimits } from "../../hooks/use-session-limits";
import { hrefForNavId, NavId } from "../../navigation/route-table";
import { isMacOS } from "../../platform";
import { useBlockingOnboardingModalOpen } from "../onboarding/blocking-onboarding-modal-store";
import { GuestGettingStartedCard } from "../onboarding/guest-getting-started-card";
import { InviteSpotlightCard } from "../onboarding/invite-spotlight";
import { useDesktopGuidedGettingStartedInput } from "../onboarding/use-desktop-guided-getting-started-input";
import {
  canOfferAccount,
  useGuestOnboarding,
} from "../onboarding/use-guest-onboarding";
import { useDesktopWorkspaceMenuHoldsInvite } from "./desktop-invite-entry-placement";

export function SidebarMacDragStrip() {
  if (!isMacOS()) {
    return null;
  }
  return <div aria-hidden="true" className="app-region-drag h-7 shrink-0" />;
}

function SessionLimitsFooter() {
  const enabled = useFeatureFlagEnabled(
    DESKTOP_SUBSCRIPTION_SESSION_LIMITS_FEATURE_FLAG_KEY
  );
  if (!enabled) {
    return null;
  }
  return <SessionLimitsFooterContent />;
}

function SessionLimitsFooterContent() {
  const state = useSessionLimits();
  if (state.status === SessionLimitsStatus.Unavailable) {
    return null;
  }
  return <SessionLimitsNav state={state} />;
}

function DesktopGuidedGettingStartedCard() {
  const guest = useGuestOnboarding();

  const takeoverOpen = useBlockingOnboardingModalOpen();

  if (takeoverOpen) {
    return null;
  }
  if (canOfferAccount(guest)) {
    return <GuestGettingStartedCard />;
  }
  return <SignedInGuidedGettingStartedCard />;
}

function SignedInGuidedGettingStartedCard() {
  const input = useDesktopGuidedGettingStartedInput();
  return <GuidedGettingStartedCard {...input} />;
}

function InviteTeamMenuItem() {
  const keepsInvite = useDesktopFooterKeepsInvite();

  if (!keepsInvite) {
    return null;
  }

  return <InviteTeamDialogItem />;
}

function InviteTeamDialogItem() {
  const [inviteOpen, setInviteOpen] = useState(false);

  return (
    <SidebarMenuItem>
      <InviteTeamDialog
        onOpenChange={setInviteOpen}
        open={inviteOpen}
        trigger={
          <SidebarMenuButton tooltip={DESKTOP_SIDEBAR_INVITE_LABEL}>
            <UserPlusIcon className="size-4" />
            <span className="truncate">{DESKTOP_SIDEBAR_INVITE_LABEL}</span>
          </SidebarMenuButton>
        }
      />
    </SidebarMenuItem>
  );
}

export function useDesktopSidebarSearch(): ReactNode {
  const { navigate } = useNavigation();
  const searchParams = useSearchParamsValue();
  const [search, setSearch] = useState(searchParams.get("search") ?? "");

  useEffect(() => {
    setSearch(searchParams.get("search") ?? "");
  }, [searchParams]);

  return (
    <SidebarSearchForm
      onClear={() => {
        setSearch("");
        navigate(hrefForNavId(NavId.Sessions));
      }}
      onSubmit={(submittedSearch: string) => {
        navigate(buildSessionsSearchHref(submittedSearch));
      }}
      onValueChange={setSearch}
      showClear={!!search || !!searchParams.get("search")}
      value={search}
    />
  );
}

function buildSessionsSearchHref(search: string): string {
  const trimmed = search.trim();
  if (!trimmed) {
    return hrefForNavId(NavId.Sessions);
  }
  const params = new URLSearchParams({ search: trimmed });
  return `${hrefForNavId(NavId.Sessions)}?${params.toString()}`;
}

export function DesktopSidebarFooterItems() {
  return (
    <>
      <SessionLimitsFooter />
      <DesktopGuidedGettingStartedCard />
      {/* ISS-14699: the arrival invite nudge, inline above the footer rows
          rather than floating over the page. Renders nothing unless it is
          owed, the sidebar is on screen, and the Getting started card above
          is not already asking "Invite teammates". */}
      <InviteSpotlightCard />
      <SidebarMenu>
        <InviteTeamMenuItem />
        {}
        <DevModeSidebarItem />
      </SidebarMenu>
    </>
  );
}

export function useDesktopFooterKeepsInvite(): boolean {
  const guest = useGuestOnboarding();

  const menuHoldsInvite = useDesktopWorkspaceMenuHoldsInvite();

  if (canOfferAccount(guest)) {
    return false;
  }
  return !menuHoldsInvite;
}
