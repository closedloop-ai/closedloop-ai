"use client";

import { OrganizationMembersSource } from "@repo/api/src/types/organization-members";
import {
  useOrganizationMembers,
  useOrganizationMembersSource,
} from "@repo/app/organizations/hooks/use-organizations";
import { SettingsPanelLoading } from "@repo/app/settings/v2/components/settings-panel-boundary";
import type { SettingsPanelProps } from "@repo/app/settings/v2/lib/settings-panel-registry";
import { hasLocalTrustedDisplayOverrides } from "@repo/auth/auth-mode";
import {
  OrganizationProfile,
  useAuth,
  useOrganization,
} from "@repo/auth/client";
import { embeddedOrganizationProfileAppearance } from "@repo/auth/components/appearance";
import { useLocalTrustedIdentity } from "@repo/auth/local-trusted-client";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { BuildingIcon } from "lucide-react";
import { type ReactNode, useEffect } from "react";
import { ThirdPartyHeadingScope } from "@/components/third-party-heading-scope";
import {
  isClerkEmbedRouterFragment,
  resolveMembersEmbedStartHash,
} from "./members-embed-start-view";
import { SeededMembersRoster } from "./seeded-members-roster";

function MembersNoOrganization() {
  return (
    <div data-members-panel-state="no-organization">
      <EmptyState
        description="Switch to a workspace to manage its members and invitations."
        icon={BuildingIcon}
        title="No workspace selected"
        titleAs="h2"
      />
    </div>
  );
}

export function MembersSettingsPanelBody({
  intent,
}: Readonly<SettingsPanelProps>) {
  const { isLoaded, organization } = useOrganization();
  const { userId } = useAuth();
  const localTrustedIdentity = useLocalTrustedIdentity();
  const vibeIdentity =
    localTrustedIdentity &&
    hasLocalTrustedDisplayOverrides(localTrustedIdentity)
      ? localTrustedIdentity
      : null;
  const readsSource =
    localTrustedIdentity === null && isLoaded && Boolean(organization);
  const source = useOrganizationMembersSource({ enabled: readsSource });
  const sourcePending = readsSource && source.isPending;
  const showsSeededRoster =
    vibeIdentity !== null || source.data === OrganizationMembersSource.Seeded;
  const roster = useOrganizationMembers({ enabled: showsSeededRoster });
  const rosterPending = showsSeededRoster && roster.isPending;
  const readError = source.error ?? roster.error;
  const embedOrganization =
    showsSeededRoster || sourcePending ? null : organization;

  useEffect(() => {
    if (!(isLoaded && embedOrganization)) {
      return;
    }
    const nextHash = resolveMembersEmbedStartHash(window.location.hash, intent);
    if (nextHash === null) {
      return;
    }
    const oldURL = window.location.href;
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}${nextHash}`
    );
    window.dispatchEvent(
      new HashChangeEvent("hashchange", {
        newURL: window.location.href,
        oldURL,
      })
    );
  }, [intent, isLoaded, embedOrganization]);

  useEffect(
    () => () => {
      if (!isClerkEmbedRouterFragment(window.location.hash)) {
        return;
      }
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}`
      );
    },
    []
  );

  if (readError) {
    throw readError;
  }
  if (sourcePending || rosterPending || !(showsSeededRoster || isLoaded)) {
    return <SettingsPanelLoading />;
  }
  if (showsSeededRoster && roster.data) {
    return (
      <MembersSection>
        <SeededMembersRoster
          currentUserId={vibeIdentity ? vibeIdentity.userId : (userId ?? "")}
          labelledBy={MEMBERS_HEADING_ID}
          members={roster.data}
        />
      </MembersSection>
    );
  }
  if (!organization) {
    return <MembersNoOrganization />;
  }

  return (
    <MembersSection>
      <ThirdPartyHeadingScope level={3}>
        <OrganizationProfile
          appearance={embeddedOrganizationProfileAppearance}
          routing="hash"
        />
      </ThirdPartyHeadingScope>
    </MembersSection>
  );
}

function MembersSection({ children }: Readonly<{ children: ReactNode }>) {
  return (
    <section aria-labelledby={MEMBERS_HEADING_ID}>
      <div className="mb-4">
        <h2
          className="font-semibold text-lg tracking-tight"
          id={MEMBERS_HEADING_ID}
        >
          Members
        </h2>
        <p className="mt-1 text-muted-foreground text-sm">
          People in this workspace, the invitations you have sent, and the roles
          they hold.
        </p>
      </div>

      {children}
    </section>
  );
}

const MEMBERS_HEADING_ID = "settings-members-heading";
