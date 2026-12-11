"use client";

import type { useUser as useClerkUser } from "@clerk/nextjs";
import { createContext, type ReactNode, useContext } from "react";
import {
  LOCAL_TRUSTED_EMAIL_ADDRESS_ID,
  LOCAL_TRUSTED_USERNAME,
  type LocalTrustedIdentity,
  resolveLocalTrustedUserProfile,
} from "./auth-mode";

const LocalTrustedIdentityContext = createContext<LocalTrustedIdentity | null>(
  null
);

export function LocalTrustedIdentityProvider({
  children,
  identity,
}: {
  children: ReactNode;
  identity: LocalTrustedIdentity | null;
}) {
  return (
    <LocalTrustedIdentityContext.Provider value={identity}>
      {children}
    </LocalTrustedIdentityContext.Provider>
  );
}

export function useLocalTrustedIdentity(): LocalTrustedIdentity | null {
  return useContext(LocalTrustedIdentityContext);
}

type ClerkUserHookResult = ReturnType<typeof useClerkUser>;
type ClerkUser = NonNullable<ClerkUserHookResult["user"]>;
type ClerkEmailAddress = ClerkUser["emailAddresses"][number];

export function resolveLocalTrustedUser(
  clerkUser: ClerkUserHookResult,
  identity: LocalTrustedIdentity | null
): ClerkUserHookResult {
  if (!identity) {
    return clerkUser;
  }
  return {
    isLoaded: true,
    isSignedIn: true,
    user: localTrustedUser(identity),
  };
}

function localTrustedUser(identity: LocalTrustedIdentity): ClerkUser {
  const profile = resolveLocalTrustedUserProfile(identity);
  const emailAddress = asClerkEmailAddress({
    emailAddress: profile.email,
    id: LOCAL_TRUSTED_EMAIL_ADDRESS_ID,
  });

  return asClerkUser({
    deleteSelfEnabled: false,
    emailAddresses: [emailAddress],
    externalAccounts: [],
    firstName: profile.firstName,
    fullName: profile.fullName,
    hasImage: false,
    id: identity.userId,
    imageUrl: "",
    lastName: profile.lastName,
    passwordEnabled: false,
    primaryEmailAddress: emailAddress,
    primaryEmailAddressId: LOCAL_TRUSTED_EMAIL_ADDRESS_ID,
    publicMetadata: {},
    unsafeMetadata: {},
    username: LOCAL_TRUSTED_USERNAME,
  });
}

function asClerkUser(fields: Partial<ClerkUser>): ClerkUser {
  return fields as ClerkUser;
}

function asClerkEmailAddress(
  fields: Partial<ClerkEmailAddress>
): ClerkEmailAddress {
  return fields as ClerkEmailAddress;
}
