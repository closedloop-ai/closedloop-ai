"use client";

import { useAuth, useOrganization } from "@repo/auth/client";
import { useLocalTrustedIdentity } from "@repo/auth/local-trusted-client";
import { useRouteParams } from "@repo/navigation/use-route-params";

export function useOrgSlug(): string {
  const params = useRouteParams();
  const { organization, isLoaded } = useOrganization();
  const { isSignedIn } = useAuth();
  const localTrustedIdentity = useLocalTrustedIdentity();

  const orgSlug = typeof params.orgSlug === "string" ? params.orgSlug : "";
  if (orgSlug) {
    return orgSlug;
  }

  if (organization?.slug) {
    return organization.slug;
  }

  if (localTrustedIdentity) {
    return localTrustedIdentity.orgSlug;
  }

  if (isLoaded && isSignedIn && process.env.NODE_ENV !== "production") {
    throw new Error(
      "No active organization — useOrgSlug must be called within an authenticated route"
    );
  }

  return "";
}

export function useNavOrgSlug(): string {
  const { organization } = useOrganization();
  const localTrustedIdentity = useLocalTrustedIdentity();
  return organization?.slug ?? localTrustedIdentity?.orgSlug ?? "";
}
