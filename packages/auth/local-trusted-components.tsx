"use client";

import {
  CreateOrganization as ClerkCreateOrganization,
  OrganizationProfile as ClerkOrganizationProfile,
  Show as ClerkShow,
  UserProfile as ClerkUserProfile,
} from "@clerk/nextjs";
import type { ComponentProps, ReactNode } from "react";
import { hasLocalTrustedRole } from "./local-trusted-claims";
import { useLocalTrustedIdentity } from "./local-trusted-client";

export function UserProfile(props: ComponentProps<typeof ClerkUserProfile>) {
  return useLocalTrustedIdentity() ? null : <ClerkUserProfile {...props} />;
}

export function OrganizationProfile(
  props: ComponentProps<typeof ClerkOrganizationProfile>
) {
  return useLocalTrustedIdentity() ? null : (
    <ClerkOrganizationProfile {...props} />
  );
}

export function CreateOrganization(
  props: ComponentProps<typeof ClerkCreateOrganization>
) {
  return useLocalTrustedIdentity() ? null : (
    <ClerkCreateOrganization {...props} />
  );
}

type ShowProps = ComponentProps<typeof ClerkShow>;

export function Show(props: ShowProps) {
  const identity = useLocalTrustedIdentity();
  if (!identity) {
    return <ClerkShow {...props} />;
  }
  const shown: ReactNode = showsForLocalTrusted(props.when)
    ? props.children
    : props.fallback;
  return <>{shown ?? null}</>;
}

export function showsForLocalTrusted(when: ShowProps["when"]): boolean {
  if (when === "signed-in") {
    return true;
  }
  if (when === "signed-out") {
    return false;
  }
  if (typeof when === "function") {
    return when(hasLocalTrustedRole);
  }
  return hasLocalTrustedRole(when);
}
