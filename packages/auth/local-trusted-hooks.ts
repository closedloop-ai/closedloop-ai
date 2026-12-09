"use client";

import {
  useAuth as useClerkAuth,
  useClerk as useClerkInstance,
  useOrganization as useClerkOrganization,
  useOrganizationList as useClerkOrganizationList,
  useReverification as useClerkReverification,
  useSession as useClerkSession,
  useUser as useClerkUser,
} from "@clerk/nextjs";
import { LOCAL_TRUSTED_CLIENT_TOKEN } from "@repo/api/src/types/local-trusted-auth";
import {
  LOCAL_TRUSTED_ORG_ROLE,
  LOCAL_TRUSTED_SESSION_ID,
  type LocalTrustedIdentity,
} from "./auth-mode";
import {
  buildLocalTrustedSessionClaims,
  hasLocalTrustedRole,
} from "./local-trusted-claims";
import {
  resolveLocalTrustedUser,
  useLocalTrustedIdentity,
} from "./local-trusted-client";

type ClerkAuthHooks = {
  useAuth: typeof useClerkAuth;
  useClerk: typeof useClerkInstance;
  useOrganization: typeof useClerkOrganization;
  useOrganizationList: typeof useClerkOrganizationList;
  useSession: typeof useClerkSession;
  useUser: typeof useClerkUser;
};

type ClerkAuthResult = ReturnType<typeof useClerkAuth>;
type ClerkInstance = ReturnType<typeof useClerkInstance>;
type ClerkSessionResult = ReturnType<typeof useClerkSession>;

const localTrustedHooksByIdentity = new WeakMap<
  LocalTrustedIdentity,
  ClerkAuthHooks
>();

export const useAuth: typeof useClerkAuth = (...args) =>
  (localTrustedHooks(useLocalTrustedIdentity())?.useAuth ?? useClerkAuth)(
    ...args
  );

export const useUser: typeof useClerkUser = () =>
  (localTrustedHooks(useLocalTrustedIdentity())?.useUser ?? useClerkUser)();

export const useOrganization: typeof useClerkOrganization = (...args) =>
  (
    localTrustedHooks(useLocalTrustedIdentity())?.useOrganization ??
    useClerkOrganization
  )(...args);

export const useOrganizationList: typeof useClerkOrganizationList = (...args) =>
  (
    localTrustedHooks(useLocalTrustedIdentity())?.useOrganizationList ??
    useClerkOrganizationList
  )(...args);

export const useSession: typeof useClerkSession = () =>
  (
    localTrustedHooks(useLocalTrustedIdentity())?.useSession ?? useClerkSession
  )();

export const useClerk: typeof useClerkInstance = () =>
  (
    localTrustedHooks(useLocalTrustedIdentity())?.useClerk ?? useClerkInstance
  )();

export const useReverification: typeof useClerkReverification = (
  fetcher,
  options
) =>
  (useLocalTrustedIdentity()
    ? callWithoutReverification
    : useClerkReverification)(fetcher, options);

const callWithoutReverification: typeof useClerkReverification =
  (fetcher) =>
  (...args) =>
    Promise.resolve(fetcher(...args));

function localTrustedHooks(
  identity: LocalTrustedIdentity | null
): ClerkAuthHooks | null {
  if (!identity) {
    return null;
  }
  let hooks = localTrustedHooksByIdentity.get(identity);
  if (!hooks) {
    hooks = buildLocalTrustedHooks(identity);
    localTrustedHooksByIdentity.set(identity, hooks);
  }
  return hooks;
}

function buildLocalTrustedHooks(
  identity: LocalTrustedIdentity
): ClerkAuthHooks {
  const auth = localTrustedAuthResult(identity);
  const user = resolveLocalTrustedUser(
    { isLoaded: false, isSignedIn: undefined, user: undefined },
    identity
  );
  const clerk = localTrustedClerk();
  const organization = noClerkOrganization();
  const organizationList = noClerkOrganizationList();
  const session: ClerkSessionResult = {
    isLoaded: true,
    isSignedIn: false,
    session: null,
  };
  return {
    useAuth: () => auth,
    useClerk: () => clerk,
    useOrganization: () => organization,
    useOrganizationList: () => organizationList,
    useSession: () => session,
    useUser: () => user,
  };
}

function localTrustedAuthResult(
  identity: LocalTrustedIdentity
): ClerkAuthResult {
  return {
    actor: null,
    getToken: () => Promise.resolve(LOCAL_TRUSTED_CLIENT_TOKEN),
    has: hasLocalTrustedRole,
    isLoaded: true,
    isSignedIn: true,
    orgId: identity.orgId,
    orgRole: LOCAL_TRUSTED_ORG_ROLE,
    orgSlug: identity.orgSlug,
    sessionClaims: buildLocalTrustedSessionClaims(identity),
    sessionId: LOCAL_TRUSTED_SESSION_ID,
    signOut: () => Promise.resolve(),
    userId: identity.userId,
  };
}

function localTrustedClerk(): ClerkInstance {
  const fields: Partial<ClerkInstance> = {
    client: undefined,
    loaded: true,
    openUserProfile: () => undefined,
    setActive: () => Promise.resolve(),
    signOut: () => Promise.resolve(),
    status: "ready",
  };
  return fields as ClerkInstance;
}

function noClerkOrganization() {
  return {
    domains: null,
    invitations: null,
    isLoaded: true,
    membership: null,
    membershipRequests: null,
    memberships: null,
    organization: null,
  } as const;
}

function noClerkOrganizationList() {
  return {
    createOrganization: undefined,
    isLoaded: false,
    setActive: undefined,
    userInvitations: emptyPage(),
    userMemberships: emptyPage(),
    userSuggestions: emptyPage(),
  } as const;
}

function emptyPage() {
  return {
    count: undefined,
    data: undefined,
    error: undefined,
    fetchNext: undefined,
    fetchPage: undefined,
    fetchPrevious: undefined,
    hasNextPage: false,
    hasPreviousPage: false,
    isError: false,
    isFetching: false,
    isLoading: false,
    page: undefined,
    pageCount: undefined,
    revalidate: undefined,
    setData: undefined,
  } as const;
}
