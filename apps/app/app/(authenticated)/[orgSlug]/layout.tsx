import { isLocalTrustedAuthActive } from "@repo/auth/auth-mode";
import { auth } from "@repo/auth/server";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import OrgIdentityProvider from "./org-identity-provider";
import { SettingsSlotHost } from "./settings-slot-host";

type OrgSlugLayoutProps = {
  readonly children: ReactNode;
  readonly settings: ReactNode;
  readonly params: Promise<{ orgSlug: string }>;
};

export default async function OrgSlugLayout({
  children,
  settings,
  params,
}: OrgSlugLayoutProps) {
  const [authState, { orgSlug }] = await Promise.all([auth(), params]);

  if (!(authState.orgSlug || authState.orgId)) {
    notFound();
  }

  return (
    <OrgIdentityProvider
      bypassClientOrgGate={isLocalTrustedAuthActive()}
      orgSlug={orgSlug}
    >
      <SettingsSlotHost slot={settings}>{children}</SettingsSlotHost>
    </OrgIdentityProvider>
  );
}
