import type { ReactNode } from "react";

export const STORYBOOK_CLERK_USER_ID = "user_test";
export const STORYBOOK_CLERK_ORG_ID = "org_test";
export const STORYBOOK_CLERK_ORG_SLUG = "org-test";

const user = {
  id: STORYBOOK_CLERK_USER_ID,
  firstName: "Dana",
  lastName: "Reyes",
  fullName: "Dana Reyes",
  username: "dana",
  imageUrl: "",
  hasImage: false,
  primaryEmailAddress: {
    id: "email_test",
    emailAddress: "dana@example.com",
  },
  primaryEmailAddressId: "email_test",
  emailAddresses: [{ id: "email_test", emailAddress: "dana@example.com" }],
  externalAccounts: [],
  passwordEnabled: false,
  publicMetadata: {},
  unsafeMetadata: {},
  reload: async () => undefined,
  update: async () => undefined,
  createExternalAccount: async () => undefined,
};

const organization = {
  id: STORYBOOK_CLERK_ORG_ID,
  slug: STORYBOOK_CLERK_ORG_SLUG,
  name: "ClosedLoop",
  imageUrl: "",
  hasImage: false,
  membersCount: 6,
  publicMetadata: {},
};

const membership = {
  id: "orgmem_test",
  role: "org:admin",
  organization,
};

const session = {
  id: "sess_test",
  status: "active",
  user,
  getToken: async () => "storybook-session-token",
};

const noop = async () => undefined;

const clerk = {
  loaded: true as boolean,
  user: user as typeof user | null,
  session,
  organization,
  signOut: noop,
  openSignIn: noop,
  openSignUp: noop,
  openUserProfile: noop,
  openOrganizationProfile: noop,
  setActive: noop,
  redirectToSignIn: noop,
  redirectToSignUp: noop,
  handleRedirectCallback: noop,
  addListener: () => () => undefined,
};

export const useAuth = () => ({
  isLoaded: true,
  isSignedIn: true,
  userId: STORYBOOK_CLERK_USER_ID,
  orgId: STORYBOOK_CLERK_ORG_ID,
  orgSlug: STORYBOOK_CLERK_ORG_SLUG,
  orgRole: membership.role,
  sessionId: session.id,
  getToken: session.getToken,
  signOut: noop,
  has: () => true,
});

export const useUser = () => ({
  isLoaded: clerk.loaded,
  isSignedIn: clerk.user !== null,
  user: clerk.user,
});

export const useOrganization = () => ({
  isLoaded: true,
  organization,
  membership,
  memberships: { data: [membership], count: 1, isLoading: false },
  invitations: { data: [], count: 0, isLoading: false },
  membershipRequests: { data: [], count: 0, isLoading: false },
});

export const useOrganizationList = () => ({
  isLoaded: true,
  setActive: noop,
  userMemberships: { data: [membership], count: 1, isLoading: false },
  userInvitations: { data: [], count: 0, isLoading: false },
  userSuggestions: { data: [], count: 0, isLoading: false },
  createOrganization: noop,
});

export const useClerk = () => clerk;

export const useSession = () => ({ isLoaded: true, isSignedIn: true, session });

const signInResource = {
  status: null,
  create: noop,
  authenticateWithRedirect: noop,
  sso: noop,
};

export const useSignIn = () => ({
  isLoaded: true,
  setActive: noop,
  signIn: signInResource,
});

export const useSignUp = () => ({
  isLoaded: true,
  setActive: noop,
  signUp: {
    status: null,
    create: noop,
    authenticateWithRedirect: noop,
  },
});

export const useReverification =
  <TArgs extends unknown[], TResult>(action: (...args: TArgs) => TResult) =>
  (...args: TArgs) =>
    action(...args);

const Passthrough = ({ children }: { children?: ReactNode }) => children;

export const ClerkProvider = Passthrough;
export const ClerkLoaded = Passthrough;
export const SignedIn = Passthrough;
export const Protect = Passthrough;
export const Show = Passthrough;
export const SignedOut = () => null;
export const ClerkLoading = () => null;
export const ClerkFailed = () => null;
export const AuthenticateWithRedirectCallback = () => null;
export const RedirectToSignIn = () => null;

function ClerkHostedRegion({ name }: { name: string }) {
  return (
    <div
      className="flex min-h-48 items-center justify-center rounded-lg border border-dashed p-6 text-muted-foreground text-sm"
      data-clerk-hosted={name}
    >
      Clerk {name}
    </div>
  );
}

export const SignIn = () => <ClerkHostedRegion name="SignIn" />;
export const SignUp = () => <ClerkHostedRegion name="SignUp" />;
export const UserProfile = () => <ClerkHostedRegion name="UserProfile" />;
export const CreateOrganization = () => (
  <ClerkHostedRegion name="CreateOrganization" />
);
export const OrganizationProfile = () => (
  <ClerkHostedRegion name="OrganizationProfile" />
);
export const UserButton = () => <ClerkHostedRegion name="UserButton" />;
export const OrganizationSwitcher = () => (
  <ClerkHostedRegion name="OrganizationSwitcher" />
);
