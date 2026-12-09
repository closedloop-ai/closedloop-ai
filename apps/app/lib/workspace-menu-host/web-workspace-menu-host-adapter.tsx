"use client";

import { DESKTOP_AUTHORIZE_PATHNAME } from "@repo/api/src/types/desktop-authorize-url";
import {
  type WorkspaceMenuCapabilities,
  type WorkspaceMenuCapability,
  WorkspaceMenuCapabilityReason,
  WorkspaceMenuEntryId,
  WorkspaceMenuHostId,
  type WorkspaceMenuProjection,
  WorkspaceMenuProjectionStatus,
  type WorkspaceMenuWorkspaceSummary,
  workspaceMenuCapabilityError,
  workspaceMenuCapabilityPending,
  workspaceMenuCapabilityReady,
  workspaceMenuCapabilityUnavailable,
} from "@repo/api/src/types/workspace-menu";
import { useLatestElectronRelease } from "@repo/app/desktop/hooks/use-electron-release";
import { withOrgSlug } from "@repo/app/documents/lib/document-navigation";
import { useDesktopAppPresence } from "@repo/app/onboarding/hooks/use-desktop-presence";
import { useOptionalAuthSnapshot } from "@repo/app/shared/auth/use-auth-snapshot";
import { WEB_CANONICAL_LANDING_HREF } from "@repo/app/shared/lib/primary-nav-destinations";
import {
  buildWebWorkspaceMenuCapabilities,
  narrowCapabilityToStanding,
  STANDINGS_WITHOUT_A_WORKSPACE,
} from "@repo/app/shared/workspace-menu-host/workspace-menu-capabilities";
import type { WorkspaceMenuHostAdapter } from "@repo/app/shared/workspace-menu-host/workspace-menu-host-adapter";
import {
  type LocalTrustedIdentity,
  resolveLocalTrustedUserProfile,
} from "@repo/auth/auth-mode";
import {
  CreateOrganization,
  useClerk,
  useOrganization,
  useOrganizationList,
  useUser,
} from "@repo/auth/client";
import { useLocalTrustedIdentity } from "@repo/auth/local-trusted-client";
import { useNavigation } from "@repo/navigation/use-navigation";
import { usePath } from "@repo/navigation/use-path";
import { useRouteParams } from "@repo/navigation/use-route-params";
import { useSearchParamsValue } from "@repo/navigation/use-search-params-value";
import { useCallback, useEffect, useMemo } from "react";
import { ThirdPartyHeadingScope } from "@/components/third-party-heading-scope";
import { useNavOrgSlug } from "@/hooks/use-org-slug";
import {
  buildDesktopOrgReturnHref,
  isDesktopAuthorizeRunPathname,
} from "@/lib/desktop-org-return";
import { useActiveOrganizationRecordName } from "./use-active-organization-record-name";

function toDownloadCapability(
  isPending: boolean,
  isError: boolean,
  downloadUrl: string | null,
  desktop: { loading: boolean; running: boolean }
): WorkspaceMenuCapability {
  // Not offered while the reader's own Desktop is online (ISS-15004, operator
  // instruction). Held as pending until that is known, so the row does not
  // appear and then vanish; a failed presence read leaves it offered.
  if (desktop.running) {
    return workspaceMenuCapabilityUnavailable(
      WorkspaceMenuCapabilityReason.DesktopAlreadyActive
    );
  }
  if (desktop.loading) {
    return workspaceMenuCapabilityPending();
  }

  if (isPending) {
    return workspaceMenuCapabilityPending();
  }
  if (isError || downloadUrl === null) {
    return workspaceMenuCapabilityError(
      WorkspaceMenuCapabilityReason.ReadFailed
    );
  }
  return workspaceMenuCapabilityReady();
}

function useWebDownloadUrl(open: boolean): {
  pending: boolean;
  isError: boolean;
  url: string | null;
} {
  const release = useLatestElectronRelease({ enabled: open });
  return {
    pending: release.isPending,
    isError: release.isError,
    url: release.data?.downloadUrl ?? null,
  };
}

function toSwitchCapability(input: {
  isError: boolean;
  isLoading: boolean;
  hasNextPage: boolean;
}): WorkspaceMenuCapability {
  if (input.isError) {
    return workspaceMenuCapabilityError(
      WorkspaceMenuCapabilityReason.ReadFailed
    );
  }
  if (input.isLoading || input.hasNextPage) {
    return workspaceMenuCapabilityPending();
  }
  return workspaceMenuCapabilityReady();
}

function useWebMemberships(open: boolean) {
  const { userMemberships, isLoaded, setActive } = useOrganizationList(
    open ? { userMemberships: { infinite: true } } : undefined
  );

  const hasNextPage = userMemberships?.hasNextPage ?? false;
  const isError = userMemberships?.isError ?? false;
  const fetchNext = userMemberships?.fetchNext;
  const isFetching = userMemberships?.isFetching ?? false;

  useEffect(() => {
    if (open && hasNextPage && !(isFetching || isError)) {
      fetchNext?.();
    }
  }, [fetchNext, hasNextPage, isError, isFetching, open]);

  return {
    setActive,
    data: userMemberships?.data ?? [],
    hasNextPage,
    isError,
    isLoading: !isLoaded || (userMemberships?.isLoading ?? false),
  };
}

function useWebWorkspaceMenuProjection({
  open,
}: {
  open: boolean;
}): WorkspaceMenuProjection {
  const { organization, isLoaded: organizationLoaded } = useOrganization();
  const { user, isLoaded: userLoaded } = useUser();
  const routeParams = useRouteParams();
  const auth = useOptionalAuthSnapshot();
  const memberships = useWebMemberships(open);
  const download = useWebDownloadUrl(open);
  const localTrustedIdentity = useLocalTrustedIdentity();
  const organizationRecordName = useActiveOrganizationRecordName(
    organization?.id ?? null
  );

  const downloadUrl = download.isError ? null : download.url;
  const localTrustedProjection = getLocalTrustedProjection(
    {
      identity: localTrustedIdentity,
      orgId: auth.orgId,
      routeOrgSlug: routeParams?.orgSlug,
      userId: auth.userId,
    },
    downloadUrl
  );

  if (localTrustedProjection && !organization) {
    return localTrustedProjection;
  }

  const standing = webWorkspaceMenuStanding({
    hasLocalTrustedIdentity: localTrustedProjection !== null,
    organization,
    organizationLoaded,
    userLoaded,
  });

  if (standing === WorkspaceMenuProjectionStatus.Pending) {
    return { status: WorkspaceMenuProjectionStatus.Pending, downloadUrl };
  }

  if (standing === WorkspaceMenuProjectionStatus.Error || !organization) {
    return {
      status: WorkspaceMenuProjectionStatus.Error,
      reason: WorkspaceMenuCapabilityReason.ReadFailed,
      downloadUrl,
    };
  }

  const activeWorkspaceName = organizationRecordName ?? organization.name;
  const workspaces: WorkspaceMenuWorkspaceSummary[] = memberships.data.map(
    ({ organization: membershipOrganization }) => ({
      id: membershipOrganization.id,
      name:
        membershipOrganization.id === organization.id
          ? activeWorkspaceName
          : membershipOrganization.name,
      slug: membershipOrganization.slug,
      imageUrl: membershipOrganization.imageUrl,
    })
  );
  const activeWorkspace: WorkspaceMenuWorkspaceSummary = {
    id: organization.id,
    name: activeWorkspaceName,
    slug: organization.slug,
    imageUrl: organization.imageUrl,
  };

  return {
    status: WorkspaceMenuProjectionStatus.Ready,
    activeWorkspace,

    workspaces: workspaces.some((workspace) => workspace.id === organization.id)
      ? workspaces
      : [activeWorkspace, ...workspaces],
    actor: {
      name: user?.fullName ?? null,
      email: user?.primaryEmailAddress?.emailAddress ?? null,
      imageUrl: user?.imageUrl ?? null,
    },
    downloadUrl,
  };
}

function useWebWorkspaceMenuCapabilities({
  open,
}: {
  open: boolean;
}): WorkspaceMenuCapabilities {
  const routeParams = useRouteParams();
  const auth = useOptionalAuthSnapshot();
  const download = useWebDownloadUrl(open);
  const desktop = useDesktopAppPresence(open);
  const memberships = useWebMemberships(open);

  const { isLoaded: organizationLoaded, organization } = useOrganization();
  const { isLoaded: userLoaded } = useUser();
  const orgSlug = useNavOrgSlug();
  const orgScoped = orgScopedCapability(organizationLoaded, orgSlug);
  const localTrustedIdentity = useLocalTrustedIdentity();
  const localTrusted = isLocalTrustedProjectionInput({
    identity: localTrustedIdentity,
    orgId: auth.orgId,
    routeOrgSlug: routeParams?.orgSlug,
    userId: auth.userId,
  });

  const standing = webWorkspaceMenuStanding({
    hasLocalTrustedIdentity: localTrusted && !organization,
    organization,
    organizationLoaded,
    userLoaded,
  });

  return {
    ...buildWebWorkspaceMenuCapabilities({
      download: toDownloadCapability(
        download.pending,
        download.isError,
        download.url,
        desktop
      ),
    }),
    [WorkspaceMenuEntryId.SwitchWorkspace]: localTrusted
      ? workspaceMenuCapabilityUnavailable(
          WorkspaceMenuCapabilityReason.NotSupportedOnHost
        )
      : narrowCapabilityToStanding(
          toSwitchCapability(memberships),
          standing,
          STANDINGS_WITHOUT_A_WORKSPACE
        ),
    [WorkspaceMenuEntryId.CreateWorkspace]: localTrusted
      ? workspaceMenuCapabilityUnavailable(
          WorkspaceMenuCapabilityReason.NotSupportedOnHost
        )
      : narrowCapabilityToStanding(
          workspaceMenuCapabilityReady(),
          standing,
          STANDINGS_WITHOUT_A_WORKSPACE
        ),
    [WorkspaceMenuEntryId.Diagnostics]: workspaceMenuCapabilityUnavailable(
      WorkspaceMenuCapabilityReason.NotSupportedOnHost
    ),
    [WorkspaceMenuEntryId.Settings]: orgScoped,
    [WorkspaceMenuEntryId.Members]: orgScoped,
  };
}

function orgScopedCapability(
  organizationLoaded: boolean,
  orgSlug: string
): WorkspaceMenuCapability {
  if (orgSlug !== "") {
    return workspaceMenuCapabilityReady();
  }
  if (!organizationLoaded) {
    return workspaceMenuCapabilityPending();
  }
  return workspaceMenuCapabilityError(WorkspaceMenuCapabilityReason.ReadFailed);
}

type LocalTrustedProjectionInput = {
  identity: LocalTrustedIdentity | null;
  orgId: string | null;
  routeOrgSlug: string | string[] | undefined;
  userId: string | null;
};

function getLocalTrustedProjection(
  input: LocalTrustedProjectionInput,
  downloadUrl: string | null
): WorkspaceMenuProjection | null {
  if (!isLocalTrustedProjectionInput(input)) {
    return null;
  }

  const workspace = {
    id: input.identity.orgId,
    name: input.identity.orgName ?? LOCAL_TRUSTED_WORKSPACE_NAME,
    slug: input.routeOrgSlug,
    imageUrl: null,
  };
  const profile = resolveLocalTrustedUserProfile(input.identity);

  return {
    status: WorkspaceMenuProjectionStatus.Ready,
    activeWorkspace: workspace,
    workspaces: [workspace],
    actor: {
      name: profile.fullName,
      email: profile.email,
      imageUrl: null,
    },

    downloadUrl,
  };
}

function isLocalTrustedProjectionInput(
  input: LocalTrustedProjectionInput
): input is LocalTrustedProjectionInput & {
  identity: LocalTrustedIdentity;
  routeOrgSlug: string;
} {
  return (
    input.identity !== null &&
    input.orgId === input.identity.orgId &&
    input.userId === input.identity.userId &&
    typeof input.routeOrgSlug === "string"
  );
}

export function useWebWorkspaceMenuHostAdapter(): WorkspaceMenuHostAdapter {
  const { navigate } = useNavigation();
  const { signOut } = useClerk();
  const createWorkspaceReturnHref = useCreateWorkspaceReturnHref();

  const { setActive } = useOrganizationList();

  const switchWorkspace = useCallback(
    async (workspace: WorkspaceMenuWorkspaceSummary) => {
      if (!setActive) {
        return;
      }

      await setActive({ organization: workspace.id });
      if (workspace.slug === null) {
        return;
      }

      navigate(withOrgSlug(workspace.slug, WEB_CANONICAL_LANDING_HREF) ?? "/");
    },
    [navigate, setActive]
  );

  return useMemo<WorkspaceMenuHostAdapter>(
    () => ({
      host: WorkspaceMenuHostId.Web,
      useWorkspaceMenuProjection: useWebWorkspaceMenuProjection,
      useWorkspaceMenuCapabilities: useWebWorkspaceMenuCapabilities,
      switchWorkspace,

      createWorkspaceSlot: (
        <ThirdPartyHeadingScope level={3}>
          <CreateOrganization
            afterCreateOrganizationUrl={createWorkspaceReturnHref}
            skipInvitationScreen
          />
        </ThirdPartyHeadingScope>
      ),
      signOut: async () => {
        await signOut();
      },
    }),
    [createWorkspaceReturnHref, signOut, switchWorkspace]
  );
}

function useCreateWorkspaceReturnHref(): string {
  const pathname = usePath();
  const searchParams = useSearchParamsValue();

  return useMemo(() => {
    if (!isDesktopAuthorizeRunPathname(pathname)) {
      return `/:slug${WEB_CANONICAL_LANDING_HREF}`;
    }
    const query = searchParams.toString();
    const authorizeTarget = query
      ? `${DESKTOP_AUTHORIZE_PATHNAME}?${query}`
      : DESKTOP_AUTHORIZE_PATHNAME;
    return buildDesktopOrgReturnHref(authorizeTarget);
  }, [pathname, searchParams]);
}

function webWorkspaceMenuStanding(input: {
  hasLocalTrustedIdentity: boolean;
  organization: unknown;
  organizationLoaded: boolean;
  userLoaded: boolean;
}): WorkspaceMenuProjectionStatus {
  if (input.hasLocalTrustedIdentity) {
    return WorkspaceMenuProjectionStatus.Ready;
  }
  if (!(input.organizationLoaded && input.userLoaded)) {
    return WorkspaceMenuProjectionStatus.Pending;
  }

  if (!input.organization) {
    return WorkspaceMenuProjectionStatus.Error;
  }
  return WorkspaceMenuProjectionStatus.Ready;
}

const LOCAL_TRUSTED_WORKSPACE_NAME = "ClosedLoop";
