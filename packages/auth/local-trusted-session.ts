import "server-only";
import type {
  auth as clerkAuth,
  currentUser as clerkCurrentUser,
} from "@clerk/nextjs/server";
import { LOCAL_TRUSTED_CLIENT_TOKEN } from "@repo/api/src/types/local-trusted-auth";
import { redirect } from "next/navigation";
import {
  LOCAL_TRUSTED_EMAIL_ADDRESS_ID,
  LOCAL_TRUSTED_ORG_ROLE,
  LOCAL_TRUSTED_SESSION_ID,
  LOCAL_TRUSTED_USERNAME,
  resolveLocalTrustedIdentity,
  resolveLocalTrustedUserProfile,
} from "./auth-mode";
import {
  buildLocalTrustedSessionClaims,
  hasLocalTrustedRole,
  SYNTHETIC_ISSUED_AT_SECONDS,
} from "./local-trusted-claims";

type ClerkAuthObject = Awaited<ReturnType<typeof clerkAuth>>;
type SignedInClerkAuthObject = Extract<
  ClerkAuthObject,
  { isAuthenticated: true }
>;
type ClerkUser = NonNullable<Awaited<ReturnType<typeof clerkCurrentUser>>>;

export function buildLocalTrustedAuth(): SignedInClerkAuthObject {
  const identity = resolveLocalTrustedIdentity();
  const sessionClaims = buildLocalTrustedSessionClaims(identity);

  const auth: SignedInClerkAuthObject = {
    actor: undefined,
    debug: () => ({ localTrusted: true }),
    factorVerificationAge: null,
    getToken: () => Promise.resolve(LOCAL_TRUSTED_CLIENT_TOKEN),
    has: hasLocalTrustedRole,
    isAuthenticated: true,
    orgId: identity.orgId,
    orgPermissions: [],
    orgRole: LOCAL_TRUSTED_ORG_ROLE,
    orgSlug: identity.orgSlug,
    redirectToSignIn: () => redirect("/sign-in"),
    redirectToSignUp: () => redirect("/sign-up"),
    sessionClaims,
    sessionId: LOCAL_TRUSTED_SESSION_ID,
    sessionStatus: "active",
    tokenType: "session_token",
    userId: identity.userId,
  };

  return auth;
}

export function buildLocalTrustedUser(): ClerkUser {
  const identity = resolveLocalTrustedIdentity();
  const profile = resolveLocalTrustedUserProfile(identity);
  const synthetic = {
    banned: false,
    createOrganizationEnabled: false,
    createOrganizationsLimit: 0,
    createdAt: SYNTHETIC_ISSUED_AT_SECONDS,
    deleteSelfEnabled: false,
    emailAddresses: [
      {
        emailAddress: profile.email,
        id: LOCAL_TRUSTED_EMAIL_ADDRESS_ID,
      },
    ],
    externalId: null,
    firstName: profile.firstName,
    fullName: profile.fullName,
    hasImage: false,
    id: identity.userId,
    imageUrl: "",
    lastName: profile.lastName,
    locked: false,
    primaryEmailAddressId: LOCAL_TRUSTED_EMAIL_ADDRESS_ID,
    primaryPhoneNumberId: null,
    primaryWeb3WalletId: null,
    privateMetadata: {},
    publicMetadata: {},
    unsafeMetadata: {},
    updatedAt: SYNTHETIC_ISSUED_AT_SECONDS,
    username: LOCAL_TRUSTED_USERNAME,
  };

  return synthetic as ClerkUser;
}
