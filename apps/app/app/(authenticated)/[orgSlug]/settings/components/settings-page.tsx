"use client";

import type { GitHubErrorCode } from "@repo/api/src/types/github-status";
import { CustomFieldsSettingsTab } from "@repo/app/custom-fields/components/custom-fields-settings-tab";
import { githubKeys } from "@repo/app/github/hooks/use-github-integration";
import { PenseroCredentialCard } from "@repo/app/settings/v2/panels/api-keys/pensero-credential-card";
import { GoogleDriveCard } from "@repo/app/settings/v2/panels/plugins/google-drive-card";
import { FeatureFlagged } from "@repo/app/shared/feature-flags/feature-flagged";
import { PENSERO_INTEGRATION_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { hasAdminRole } from "@repo/app/shared/lib/role-utils";
import { TagsSettingsTab } from "@repo/app/tags/components/tags-settings-tab";
import { OrganizationProfile, Show, UserProfile } from "@repo/auth/client";
import {
  embeddedOrganizationProfileAppearance,
  embeddedProfileAppearance,
} from "@repo/auth/components/appearance";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/design-system/components/ui/card";
import { Separator } from "@repo/design-system/components/ui/separator";
import { toast } from "@repo/design-system/components/ui/sonner";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@repo/design-system/components/ui/tabs";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useState } from "react";
import { ThirdPartyHeadingScope } from "@/components/third-party-heading-scope";
import { SettingsTab } from "../settings-tabs";
import { ApiKeysSettingsPanel } from "./api-keys-settings-panel";
import { GitHubIntegrationCard } from "./github-integration-card";
import { OrganizationSlugSettings } from "./organization-slug-settings";
import { SessionFrustrationCard } from "./session-frustration-card";
import { TranscriptSearchCard } from "./transcript-search-card";

export type SettingsPageProperties = {
  initialTab: string;
  isAdmin: boolean;
};

export function SettingsPage({
  initialTab,
  isAdmin,
}: Readonly<SettingsPageProperties>) {
  const searchParams = useSearchParamsValue();
  const queryClient = useQueryClient();
  const [selectedTab, setSelectedTab] = useState(initialTab);
  const [requestedTab, setRequestedTab] = useState(initialTab);
  if (requestedTab !== initialTab) {
    setRequestedTab(initialTab);
    setSelectedTab(initialTab);
  }

  useEffect(() => {
    const githubStatus = searchParams.get("github");
    const errorCode = searchParams.get("code");
    const googleStatus = searchParams.get("google");

    const isTerminalGithubStatus =
      githubStatus === "connected" || githubStatus === "error";

    if (githubStatus === "connected") {
      toast.success("GitHub connected successfully");
    } else if (githubStatus === "error") {
      const message =
        GITHUB_ERROR_MESSAGES[errorCode ?? ""] ?? "An error occurred.";
      toast.error(message);
    }
    if (isTerminalGithubStatus) {
      queryClient.invalidateQueries({ queryKey: githubKeys.all });
    }

    if (googleStatus === "success") {
      toast.success("Google Drive connected successfully");
    } else if (googleStatus === "error") {
      toast.error("Failed to connect Google Drive");
    }

    if (isTerminalGithubStatus || googleStatus) {
      globalThis.history.replaceState({}, "", globalThis.location.pathname);
    }
  }, [queryClient, searchParams]);

  useScrollToDeepLinkedCard();

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-auto p-6">
      <div>
        <h1 className="font-semibold text-2xl tracking-tight">Settings</h1>
        <p className="text-muted-foreground">
          Manage your account settings and preferences.
        </p>
      </div>

      <Separator />

      <Tabs
        className="flex-1"
        onValueChange={setSelectedTab}
        value={selectedTab}
      >
        <TabsList className="max-w-full overflow-x-auto">
          <TabsTrigger
            className="flex-initial px-4"
            value={SettingsTab.Profile}
          >
            Profile
          </TabsTrigger>
          <TabsTrigger
            className="flex-initial px-4"
            value={SettingsTab.Organization}
          >
            Organization
          </TabsTrigger>
          {isAdmin ? (
            <TabsTrigger
              className="flex-initial px-4"
              value={SettingsTab.CustomFields}
            >
              Custom Fields
            </TabsTrigger>
          ) : null}
          <TabsTrigger className="flex-initial px-4" value={SettingsTab.Tags}>
            Tags
          </TabsTrigger>
          <TabsTrigger
            className="flex-initial px-4"
            value={SettingsTab.Integrations}
          >
            Compute & Integrations
          </TabsTrigger>
          <TabsTrigger
            className="flex-initial px-4"
            value={SettingsTab.ApiKeys}
          >
            API Keys
          </TabsTrigger>
        </TabsList>

        <TabsContent className="mt-3 space-y-6" value={SettingsTab.Profile}>
          <Card>
            <CardContent>
              <ThirdPartyHeadingScope>
                <UserProfile
                  appearance={embeddedProfileAppearance}
                  routing="hash"
                />
              </ThirdPartyHeadingScope>
            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent
          className="mt-3 space-y-6"
          value={SettingsTab.Organization}
        >
          <Card>
            <CardContent>
              <ThirdPartyHeadingScope>
                <OrganizationProfile
                  appearance={embeddedOrganizationProfileAppearance}
                  routing="hash"
                />
              </ThirdPartyHeadingScope>
            </CardContent>
          </Card>
          <OrganizationSlugSettings isAdmin={isAdmin} />
          <TranscriptSearchCard isAdmin={isAdmin} />
          <SessionFrustrationCard isAdmin={isAdmin} />
        </TabsContent>

        <AdminOnlyTabContent value={SettingsTab.CustomFields}>
          <CustomFieldsSettingsTab />
        </AdminOnlyTabContent>

        <TabsContent className="mt-3 space-y-6" value={SettingsTab.Tags}>
          <TagsSettingsTab />
        </TabsContent>

        <TabsContent
          className="mt-3 space-y-6"
          value={SettingsTab.Integrations}
        >
          <GitHubIntegrationCard />
          <FeatureFlagged flag="google-drive">
            <GoogleDriveCard />
          </FeatureFlagged>
          <FeatureFlagged flag={PENSERO_INTEGRATION_FEATURE_FLAG_KEY}>
            <PenseroCredentialCard isAdmin={isAdmin} />
          </FeatureFlagged>
        </TabsContent>

        <TabsContent className="mt-3 space-y-6" value={SettingsTab.ApiKeys}>
          <ApiKeysSettingsPanel />
        </TabsContent>
      </Tabs>
    </div>
  );
}

function AdminOnlyTabContent({
  value,
  children,
}: Readonly<{ value: SettingsTab; children: ReactNode }>) {
  return (
    <TabsContent className="mt-3 space-y-6" value={value}>
      <Show
        fallback={
          <Card>
            <CardHeader>
              <CardTitle>Admins only</CardTitle>
              <CardDescription>
                You need an organization admin or owner role to view this
                section.
              </CardDescription>
            </CardHeader>
          </Card>
        }
        when={hasAdminRole}
      >
        {children}
      </Show>
    </TabsContent>
  );
}

const GITHUB_ERROR_MESSAGES: Record<string, string> = Object.assign(
  Object.create(null),
  {
    not_authenticated: "Please sign in to connect GitHub.",
    not_configured: "GitHub integration is not configured.",
    missing_params: "Invalid authorization request. Please try again.",
    invalid_state: "Security validation failed. Please try again.",
    connection_failed: "Failed to connect to GitHub. Please try again.",
    oauth_failed: "Authorization failed. Please try again.",
  } satisfies Record<GitHubErrorCode, string>
);

function useScrollToDeepLinkedCard(): void {
  useEffect(() => {
    const anchorId = globalThis.location.hash.slice(1);
    if (!anchorId) {
      return;
    }
    const target = globalThis.document.getElementById(anchorId);
    if (!target) {
      return;
    }
    target.scrollIntoView({ block: "start" });
    target.focus({ preventScroll: true });
  }, []);
}
