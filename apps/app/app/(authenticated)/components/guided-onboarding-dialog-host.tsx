"use client";

import type { GuidedOnboardingSnapshot } from "@repo/api/src/types/onboarding-guided";
import {
  isBlockingPhase,
  OnboardingHost,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase";
import { useGitHubIntegrationStatus } from "@repo/app/github/hooks/use-github-integration";
import { ClosedloopBrandLockup } from "@repo/app/onboarding/components/closedloop-brand-lockup";
import type {
  OnboardingOrganizationJoin,
  OnboardingPendingOrganizationInvitation,
} from "@repo/app/onboarding/components/guided-onboarding-data";
import { OnboardingJoinAuthority } from "@repo/app/onboarding/components/guided-onboarding-data";
import { GuidedOnboardingDialogHost } from "@repo/app/onboarding/components/guided-onboarding-dialog-host";
import type { OrganizationDetails } from "@repo/app/onboarding/components/guided-onboarding-types";
import { useGuidedOnboardingSnapshot } from "@repo/app/onboarding/hooks/use-guided-onboarding";
import { isDesktopAuthorizeConsentPath } from "@repo/app/onboarding/lib/desktop-authorize-consent-path";
import { resolveJoinableOrganization } from "@repo/app/onboarding/lib/guided-onboarding-joinable-organization";
import { useUpdateOrganization } from "@repo/app/organizations/hooks/use-organizations";
import { useOrganizationIdentityResync } from "@repo/app/shared/auth/use-organization-identity-resync";
import { useCurrentUser } from "@repo/app/users/hooks/use-users";
import {
  useClerk,
  useOrganization,
  useOrganizationList,
  useUser,
} from "@repo/auth/client";
import { useNavigation } from "@repo/navigation/use-navigation";
import { usePath } from "@repo/navigation/use-path";
import { useSyncExternalStore } from "react";
import { useGitHubAuthorizeHref } from "@/hooks/use-github-authorize-href";
import { useNavOrgSlug } from "@/hooks/use-org-slug";
import { isDesktopOwnedRun } from "./guided-onboarding-run-ownership";

export function WebGuidedOnboardingDialogHost() {
  const pathname = usePath();
  const onDesktopAuthorizeConsent = isDesktopAuthorizeConsentPath(pathname);
  const orgSlug = useNavOrgSlug();
  const { navigate } = useNavigation();
  const { signOut } = useClerk();

  const { isLoaded: organizationLoaded, organization } = useOrganization();

  const {
    createOrganization,
    isLoaded: organizationListLoaded,
    setActive,
    userInvitations,
    userMemberships,
  } = useOrganizationList(
    onDesktopAuthorizeConsent
      ? undefined
      : { userInvitations: true, userMemberships: true }
  );
  const membershipsReported = useLookupReported(userMemberships);
  const invitationsReported = useLookupReported(userInvitations);
  const { user } = useUser();
  const currentUser = useCurrentUser();
  const updateOrganization = useUpdateOrganization();
  const resyncOrganizationIdentity = useOrganizationIdentityResync();
  const githubStatus = useGitHubIntegrationStatus({
    enabled: Boolean(orgSlug) && !onDesktopAuthorizeConsent,
  });
  const dashboardHref = orgSlug ? `/${orgSlug}/dashboard` : "/";
  const githubAuthorizeHref = useGitHubAuthorizeHref({ returnTo: pathname });
  const email =
    user?.primaryEmailAddress?.emailAddress ??
    user?.emailAddresses.at(0)?.emailAddress ??
    null;
  const organizationName = organization?.name ?? "";
  const joinableOrganization = resolveJoinableOrganization({
    activeOrganizationName: organizationName,

    joinableOrganizations: [
      ...(userMemberships?.data ?? []).map((membership) => ({
        join: {
          authority: OnboardingJoinAuthority.Membership,
          id: membership.organization.id,
        },
        name: membership.organization.name,
      })),
      ...(userInvitations?.data ?? []).map((invitation) => ({
        join: {
          authority: OnboardingJoinAuthority.Invitation,
          id: invitation.id,
        },
        name: invitation.publicOrganizationData.name,
      })),
    ],

    lookupFailed:
      (userMemberships?.isError ?? false) ||
      (userInvitations?.isError ?? false),

    lookupRetrying:
      (userMemberships?.isError === true &&
        userMemberships?.isFetching === true) ||
      (userInvitations?.isError === true &&
        userInvitations?.isFetching === true),
    lookupSettled:
      organizationLoaded &&
      organizationListLoaded &&
      membershipsReported &&
      invitationsReported,
  });

  // ISS-15004 (PRD-856 R10.3): an account holding a pending invitation while
  // already acting in an organization (a self-created, otherwise-empty one) must
  // still be offered the invitation, so the Choose step offers it beside the
  // active organization. The same Clerk invitation list as the Join row above.
  const pendingOrganizationInvitation = resolvePendingOrganizationInvitation(
    organization !== null && organization !== undefined,
    userInvitations?.data
  );

  const guidedSnapshot = useGuidedOnboardingSnapshot(OnboardingHost.Web, {
    enabled: !onDesktopAuthorizeConsent,
    refetchOnWindowFocus: "always",
    refetchInterval: (query) => desktopHandoffPollInterval(query.state.data),
  });

  if (onDesktopAuthorizeConsent) {
    return null;
  }

  if (isDesktopOwnedRun(guidedSnapshot.data)) {
    return null;
  }

  return (
    <GuidedOnboardingDialogHost
      account={email ? { email, status: "signed-in" } : undefined}
      allowStagedOrganizationLogo
      analysisStarted={false}
      brand={<ClosedloopBrandLockup />}
      dashboardActive={pathname === dashboardHref}
      desktopMode={false}
      githubStatus={githubStatus.data}
      host={OnboardingHost.Web}
      joinableOrganization={joinableOrganization}
      onBackFallback={() => navigate(dashboardHref)}
      onConnectGitHub={() => navigate(githubAuthorizeHref)}
      onCreateOrganization={handleCreateOrganization}
      onDashboardAvailable={() => navigate(dashboardHref)}
      onJoinOrganization={handleJoinOrganization}
      onRenameOrganization={handleRenameOrganization}
      onRetryJoinableOrganizationLookup={retryJoinableOrganizationLookup}
      onSignOut={() => signOut()}
      organizationChosen={Boolean(organization)}
      organizationInvitationsLoading={
        Boolean(organization) &&
        userInvitations !== undefined &&
        !(organizationListLoaded && invitationsReported)
      }
      organizationName={organizationName}
      organizationSlug={orgSlug}
      pendingOrganizationInvitation={pendingOrganizationInvitation}
    />
  );

  async function retryJoinableOrganizationLookup() {
    await Promise.allSettled([
      userMemberships?.revalidate?.(),
      userInvitations?.revalidate?.(),
    ]);
  }

  async function handleJoinOrganization(join: OnboardingOrganizationJoin) {
    if (!setActive) {
      throw new Error("Organization switching is unavailable.");
    }
    if (join.authority === OnboardingJoinAuthority.Membership) {
      await setActive({ organization: join.id });
      return;
    }
    const invitation = (userInvitations?.data ?? []).find(
      (candidate) => candidate.id === join.id
    );
    if (!invitation) {
      throw new Error("That invitation is no longer available.");
    }
    const accepted = await invitation.accept();
    await setActive({ organization: accepted.publicOrganizationData.id });
  }

  async function handleRenameOrganization({
    name,
    slug,
  }: {
    name: string;
    slug: string;
  }) {
    const organizationId = currentUser.data?.organizationId;
    if (!organizationId) {
      throw new Error("No active organization to rename.");
    }
    const updated = await updateOrganization.mutateAsync({
      id: organizationId,
      name,
      slug,
    });
    await resyncOrganizationIdentity(updated.slug);
  }

  async function handleCreateOrganization({
    logoFile,
    name,
    slug,
  }: OrganizationDetails) {
    if (!(createOrganization && setActive)) {
      throw new Error("Organization creation is unavailable.");
    }

    const createdOrganization = await createOrganization({ name, slug });
    const activeOrganization = logoFile
      ? await createdOrganization.setLogo({ file: logoFile })
      : createdOrganization;
    await setActive({ organization: activeOrganization.id });
  }
}

type ClerkLookupResource = {
  count?: number;
  data?: unknown;
  isError?: boolean;
  isFetching?: boolean;
  isLoading?: boolean;
};

const ONLINE_EVENTS = ["online", "offline"] as const;

function subscribeToConnectivity(onChange: () => void): () => void {
  const target = globalThis.window;
  if (!target) {
    return () => undefined;
  }
  for (const event of ONLINE_EVENTS) {
    target.addEventListener(event, onChange);
  }
  return () => {
    for (const event of ONLINE_EVENTS) {
      target.removeEventListener(event, onChange);
    }
  };
}

function useOnline(): boolean {
  return useSyncExternalStore(
    subscribeToConnectivity,
    () => globalThis.navigator?.onLine !== false,
    () => true
  );
}

function useLookupReported(resource: ClerkLookupResource | undefined): boolean {
  const online = useOnline();
  if (!resource) {
    return false;
  }

  if (resource.isError === true) {
    return true;
  }
  if (
    (Array.isArray(resource.data) && resource.data.length > 0) ||
    (resource.count ?? 0) > 0
  ) {
    return true;
  }
  return online && resource.isFetching !== true && resource.isLoading !== true;
}

function desktopHandoffPollInterval(
  snapshot: GuidedOnboardingSnapshot | undefined
): number | false {
  if (
    !snapshot ||
    snapshot.state.resuming ||
    !isBlockingPhase(snapshot.state.phase)
  ) {
    return false;
  }
  return snapshot.state.phase === OnboardingPhase.DownloadDesktop ||
    snapshot.context.desktopAppDownloaded
    ? DESKTOP_HANDOFF_POLL_INTERVAL_MS
    : false;
}

const DESKTOP_HANDOFF_POLL_INTERVAL_MS = 5000;

function resolvePendingOrganizationInvitation(
  organizationActive: boolean,
  invitations:
    | readonly {
        id: string;
        publicOrganizationData: { name: string };
      }[]
    | undefined
): OnboardingPendingOrganizationInvitation | undefined {
  if (!organizationActive) {
    return undefined;
  }
  const invitation = invitations?.find(
    (candidate) => candidate.publicOrganizationData.name.trim() !== ""
  );
  if (!invitation) {
    return undefined;
  }
  return {
    join: {
      authority: OnboardingJoinAuthority.Invitation,
      id: invitation.id,
    },
    name: invitation.publicOrganizationData.name.trim(),
  };
}
