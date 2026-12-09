import {
  WorkspaceMenuCapabilityReason,
  WorkspaceMenuCapabilityStatus,
  WorkspaceMenuEntryId,
  WorkspaceMenuProjectionStatus,
} from "@repo/api/src/types/workspace-menu";
import { AuthAdapterProvider } from "@repo/app/shared/auth/provider";
import { createStaticAuthAdapter } from "@repo/app/shared/auth/static-auth-adapter";
import {
  LOCAL_TRUSTED_ORG_ID,
  LOCAL_TRUSTED_ORG_SLUG,
  LOCAL_TRUSTED_USER_ID,
} from "@repo/auth/auth-mode";
import { LocalTrustedIdentityProvider } from "@repo/auth/local-trusted-client";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import {
  WebFeatureFlagProvider,
  withWebFeatureFlagProvider,
} from "@/__tests__/helpers/web-feature-flag-provider";

const LOCAL_TRUSTED_IDENTITY = {
  orgId: LOCAL_TRUSTED_ORG_ID,
  orgSlug: LOCAL_TRUSTED_ORG_SLUG,
  userId: LOCAL_TRUSTED_USER_ID,
};

const SEEDED_SANDBOX_IDENTITY = {
  orgId: "org_2seededsandbox",
  orgSlug: "seed-sandbox",
  userId: "user_2seededsandbox",
};

const release = vi.hoisted(() => ({
  isPending: false,
  isError: false,
  data: null as { downloadUrl: string } | null,
}));
const identity = vi.hoisted(() => ({
  organization: {
    id: "org_1",
    name: "Closedloop",
    slug: "closedloop",
    imageUrl: null,
  } as {
    id: string;
    name: string;
    slug: string;
    imageUrl: string | null;
  } | null,
  organizationLoaded: true,
  user: {
    fullName: "Ada Lovelace",
    primaryEmailAddress: { emailAddress: "ada@closedloop.ai" },
    imageUrl: null,
  } as {
    fullName: string | null;
    primaryEmailAddress: { emailAddress: string } | null;
    imageUrl: string | null;
  } | null,
  userLoaded: true,
}));
const routeParams = vi.hoisted(() => ({
  current: {
    orgSlug: "closedloop" as string | string[] | undefined,
  } as { orgSlug: string | string[] | undefined } | undefined,
}));
const memberships = vi.hoisted(() => ({
  data: [] as { organization: Record<string, unknown> }[],
  hasNextPage: false,
  isFetching: false,
  isLoading: false,
  isError: false,
  fetchNext: vi.fn(),
}));

vi.mock("@repo/auth/client", () => ({
  CreateOrganization: () => null,
  useClerk: () => ({ signOut: () => Promise.resolve() }),
  useOrganization: () => ({
    organization: identity.organization,
    isLoaded: identity.organizationLoaded,
  }),
  useUser: () => ({
    user: identity.user,
    isLoaded: identity.userLoaded,
  }),
  useOrganizationList: () => ({
    isLoaded: true,
    setActive: vi.fn(),
    userMemberships: memberships,
  }),
}));

const desktopPresence = vi.hoisted(() => ({ loading: false, running: false }));
vi.mock("@repo/app/onboarding/hooks/use-desktop-presence", () => ({
  useDesktopAppPresence: () => ({ ...desktopPresence }),
}));
vi.mock("@repo/app/desktop/hooks/use-electron-release", () => ({
  useLatestElectronRelease: () => release,
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));

vi.mock("@repo/navigation/use-route-params", () => ({
  useRouteParams: () => routeParams.current,
}));

vi.mock("@repo/analytics/client", () => ({
  useFeatureFlag: () => undefined,
}));

vi.mock("../use-active-organization-record-name", () => ({
  useActiveOrganizationRecordName: () => null,
}));

const { useWebWorkspaceMenuHostAdapter } = await import(
  "../web-workspace-menu-host-adapter"
);

const RELEASE_DOWNLOAD_URL = "https://example.com/Closedloop-universal.dmg";

function readAdapter(
  open = true,
  wrapper?: (props: { children: ReactNode }) => ReactNode
) {
  const { result } = renderHook(
    () => {
      const adapter = useWebWorkspaceMenuHostAdapter();
      return {
        projection: adapter.useWorkspaceMenuProjection({ open }),
        capabilities: adapter.useWorkspaceMenuCapabilities({ open }),
      };
    },
    {
      wrapper: wrapper
        ? withWebFeatureFlagProvider(wrapper)
        : WebFeatureFlagProvider,
    }
  );
  return result.current;
}

beforeEach(() => {
  release.isPending = false;
  release.isError = false;
  release.data = { downloadUrl: RELEASE_DOWNLOAD_URL };
  identity.organization = {
    id: "org_1",
    name: "Closedloop",
    slug: "closedloop",
    imageUrl: null,
  };
  identity.organizationLoaded = true;
  identity.user = {
    fullName: "Ada Lovelace",
    primaryEmailAddress: { emailAddress: "ada@closedloop.ai" },
    imageUrl: null,
  };
  identity.userLoaded = true;
  routeParams.current = { orgSlug: "closedloop" };
  memberships.data = [];
  memberships.hasNextPage = false;
  memberships.isFetching = false;
  memberships.isLoading = false;
  memberships.isError = false;
  memberships.fetchNext = vi.fn();
});

describe("local trusted auth", () => {
  test("uses the synthetic auth identity when Clerk has no browser organization", () => {
    identity.organization = null;
    identity.organizationLoaded = false;
    identity.user = null;
    identity.userLoaded = false;
    routeParams.current = { orgSlug: "closedloop-ai" };

    const wrapper = ({ children }: { children: ReactNode }) => (
      <LocalTrustedIdentityProvider identity={LOCAL_TRUSTED_IDENTITY}>
        <AuthAdapterProvider
          adapter={createStaticAuthAdapter({
            orgId: LOCAL_TRUSTED_ORG_ID,
            userId: LOCAL_TRUSTED_USER_ID,
          })}
        >
          {children}
        </AuthAdapterProvider>
      </LocalTrustedIdentityProvider>
    );

    const { projection, capabilities } = readAdapter(true, wrapper);

    expect(projection.status).toBe(WorkspaceMenuProjectionStatus.Ready);
    expect(capabilities[WorkspaceMenuEntryId.SwitchWorkspace].status).toBe(
      WorkspaceMenuCapabilityStatus.Unavailable
    );
  });

  test("falls back to normal Clerk states when route params are absent", () => {
    identity.organization = null;
    identity.organizationLoaded = false;
    identity.user = null;
    identity.userLoaded = false;
    routeParams.current = undefined;

    const wrapper = ({ children }: { children: ReactNode }) => (
      <LocalTrustedIdentityProvider identity={LOCAL_TRUSTED_IDENTITY}>
        <AuthAdapterProvider
          adapter={createStaticAuthAdapter({
            orgId: LOCAL_TRUSTED_ORG_ID,
            userId: LOCAL_TRUSTED_USER_ID,
          })}
        >
          {children}
        </AuthAdapterProvider>
      </LocalTrustedIdentityProvider>
    );

    const { projection, capabilities } = readAdapter(true, wrapper);

    expect(projection.status).toBe(WorkspaceMenuProjectionStatus.Pending);
    expect(capabilities[WorkspaceMenuEntryId.SwitchWorkspace].status).toBe(
      WorkspaceMenuCapabilityStatus.Pending
    );
    expect(capabilities[WorkspaceMenuEntryId.SwitchWorkspace].status).not.toBe(
      WorkspaceMenuCapabilityStatus.Unavailable
    );
  });

  test("follows an OVERRIDDEN synthetic identity, not the fixed default ids", () => {
    identity.organization = null;
    identity.organizationLoaded = false;
    identity.user = null;
    identity.userLoaded = false;
    routeParams.current = { orgSlug: SEEDED_SANDBOX_IDENTITY.orgSlug };

    const wrapper = ({ children }: { children: ReactNode }) => (
      <LocalTrustedIdentityProvider identity={SEEDED_SANDBOX_IDENTITY}>
        <AuthAdapterProvider
          adapter={createStaticAuthAdapter({
            orgId: SEEDED_SANDBOX_IDENTITY.orgId,
            userId: SEEDED_SANDBOX_IDENTITY.userId,
          })}
        >
          {children}
        </AuthAdapterProvider>
      </LocalTrustedIdentityProvider>
    );

    const { projection, capabilities } = readAdapter(true, wrapper);

    expect(projection.status).toBe(WorkspaceMenuProjectionStatus.Ready);
    if (projection.status !== WorkspaceMenuProjectionStatus.Ready) {
      throw new Error(`expected a Ready projection, got ${projection.status}`);
    }
    expect(projection.activeWorkspace?.id).toBe(SEEDED_SANDBOX_IDENTITY.orgId);
    expect(capabilities[WorkspaceMenuEntryId.SwitchWorkspace].status).toBe(
      WorkspaceMenuCapabilityStatus.Unavailable
    );
  });

  test("ignores a synthetic identity that is not the signed-in one", () => {
    identity.organization = null;
    identity.organizationLoaded = false;
    identity.user = null;
    identity.userLoaded = false;
    routeParams.current = { orgSlug: LOCAL_TRUSTED_ORG_SLUG };

    const wrapper = ({ children }: { children: ReactNode }) => (
      <LocalTrustedIdentityProvider identity={LOCAL_TRUSTED_IDENTITY}>
        <AuthAdapterProvider
          adapter={createStaticAuthAdapter({
            orgId: SEEDED_SANDBOX_IDENTITY.orgId,
            userId: SEEDED_SANDBOX_IDENTITY.userId,
          })}
        >
          {children}
        </AuthAdapterProvider>
      </LocalTrustedIdentityProvider>
    );

    const { projection } = readAdapter(true, wrapper);

    expect(projection.status).not.toBe(WorkspaceMenuProjectionStatus.Ready);
  });

  test("carries the resolved release URL, so the download row can render", () => {
    identity.organization = null;
    identity.organizationLoaded = false;
    identity.user = null;
    identity.userLoaded = false;
    routeParams.current = { orgSlug: "closedloop-ai" };

    const wrapper = ({ children }: { children: ReactNode }) => (
      <LocalTrustedIdentityProvider identity={LOCAL_TRUSTED_IDENTITY}>
        <AuthAdapterProvider
          adapter={createStaticAuthAdapter({
            orgId: LOCAL_TRUSTED_ORG_ID,
            userId: LOCAL_TRUSTED_USER_ID,
          })}
        >
          {children}
        </AuthAdapterProvider>
      </LocalTrustedIdentityProvider>
    );

    const { projection } = readAdapter(true, wrapper);

    expect(projection).toMatchObject({
      status: WorkspaceMenuProjectionStatus.Ready,
      downloadUrl: RELEASE_DOWNLOAD_URL,
    });
  });
});

describe("the download read does not gate the menu", () => {
  test("a pending release still yields a Ready projection", () => {
    release.isPending = true;
    release.data = null;

    const { projection, capabilities } = readAdapter();

    expect(projection.status).toBe(WorkspaceMenuProjectionStatus.Ready);
    expect(capabilities[WorkspaceMenuEntryId.DownloadDesktop].status).toBe(
      WorkspaceMenuCapabilityStatus.Pending
    );
  });

  test("a pending release is Pending, never Unavailable or Error", () => {
    release.isPending = true;
    release.data = null;

    const status =
      readAdapter().capabilities[WorkspaceMenuEntryId.DownloadDesktop].status;

    expect(status).not.toBe(WorkspaceMenuCapabilityStatus.Unavailable);
    expect(status).not.toBe(WorkspaceMenuCapabilityStatus.Error);
  });

  test("a failed release is an Error, and the menu is still Ready", () => {
    release.isError = true;
    release.data = null;

    const { projection, capabilities } = readAdapter();

    expect(projection.status).toBe(WorkspaceMenuProjectionStatus.Ready);
    expect(capabilities[WorkspaceMenuEntryId.DownloadDesktop].status).toBe(
      WorkspaceMenuCapabilityStatus.Error
    );
  });
});

describe("the download entry and an online Desktop (ISS-15004)", () => {
  afterEach(() => {
    desktopPresence.loading = false;
    desktopPresence.running = false;
  });

  test("is not offered while the reader's own Desktop is online", () => {
    desktopPresence.running = true;

    const { capabilities } = readAdapter();

    expect(capabilities[WorkspaceMenuEntryId.DownloadDesktop]).toEqual({
      status: WorkspaceMenuCapabilityStatus.Unavailable,
      reason: WorkspaceMenuCapabilityReason.DesktopAlreadyActive,
    });
  });

  test("waits for the presence read before offering it", () => {
    desktopPresence.loading = true;

    expect(
      readAdapter().capabilities[WorkspaceMenuEntryId.DownloadDesktop].status
    ).toBe(WorkspaceMenuCapabilityStatus.Pending);
  });

  test("is offered when no Desktop of the reader's is online", () => {
    expect(
      readAdapter().capabilities[WorkspaceMenuEntryId.DownloadDesktop].status
    ).toBe(WorkspaceMenuCapabilityStatus.Ready);
  });
});

describe("the membership read gates only the SWITCHER", () => {
  test("an unfinished page leaves the menu Ready and the switcher Pending", () => {
    memberships.hasNextPage = true;

    const { projection, capabilities } = readAdapter();

    expect(projection.status).toBe(WorkspaceMenuProjectionStatus.Ready);
    expect(capabilities[WorkspaceMenuEntryId.SwitchWorkspace].status).toBe(
      WorkspaceMenuCapabilityStatus.Pending
    );
  });

  test("a failed page is an Error, and does not wait forever", () => {
    memberships.hasNextPage = true;
    memberships.isError = true;

    const { projection, capabilities } = readAdapter();

    expect(projection.status).toBe(WorkspaceMenuProjectionStatus.Ready);
    expect(capabilities[WorkspaceMenuEntryId.SwitchWorkspace].status).toBe(
      WorkspaceMenuCapabilityStatus.Error
    );
    expect(memberships.fetchNext).not.toHaveBeenCalled();
  });

  test("a further page is fetched rather than silently dropped", () => {
    memberships.hasNextPage = true;

    readAdapter();

    expect(memberships.fetchNext).toHaveBeenCalled();
  });

  test("no further fetch is issued while one is already in flight", () => {
    memberships.hasNextPage = true;
    memberships.isFetching = true;

    readAdapter();

    expect(memberships.fetchNext).not.toHaveBeenCalled();
  });
});

describe("a closed menu fetches nothing", () => {
  test("no membership pagination runs while the menu is shut", () => {
    memberships.hasNextPage = true;

    readAdapter(false);

    expect(memberships.fetchNext).not.toHaveBeenCalled();
  });

  test("the trigger still names the workspace with the menu shut", () => {
    const { projection } = readAdapter(false);

    expect(projection.status).toBe(WorkspaceMenuProjectionStatus.Ready);
    if (projection.status !== WorkspaceMenuProjectionStatus.Ready) {
      throw new Error("expected Ready");
    }
    expect(projection.activeWorkspace.name).toBe("Closedloop");
  });

  test("reports the Diagnostics entry as not supported on web, with no href", () => {
    const { capabilities } = readAdapter();

    expect(capabilities[WorkspaceMenuEntryId.Diagnostics]).toStrictEqual({
      reason: WorkspaceMenuCapabilityReason.NotSupportedOnHost,
      status: WorkspaceMenuCapabilityStatus.Unavailable,
    });
    const { result } = renderHook(() => useWebWorkspaceMenuHostAdapter(), {
      wrapper: WebFeatureFlagProvider,
    });
    expect(result.current.diagnosticsHref).toBeUndefined();
  });
});

describe("org-scoped destinations follow the slug the link builder reads", () => {
  test("a settled read with no organization reports them as a failed read", () => {
    identity.organization = null;

    const { projection, capabilities } = readAdapter();

    expect(projection.status).toBe(WorkspaceMenuProjectionStatus.Error);
    for (const entry of [
      WorkspaceMenuEntryId.Settings,
      WorkspaceMenuEntryId.Members,
    ]) {
      expect(capabilities[entry].status).toBe(
        WorkspaceMenuCapabilityStatus.Error
      );
      expect(capabilities[entry]).toMatchObject({
        reason: WorkspaceMenuCapabilityReason.ReadFailed,
      });
    }
  });

  test("an unresolved organization is Pending, not a verdict about this host", () => {
    identity.organization = null;
    identity.organizationLoaded = false;

    const { capabilities } = readAdapter();

    expect(capabilities[WorkspaceMenuEntryId.Settings].status).toBe(
      WorkspaceMenuCapabilityStatus.Pending
    );
  });

  test("a resolved organization keeps both entries Ready", () => {
    const { capabilities } = readAdapter();

    for (const entry of [
      WorkspaceMenuEntryId.Settings,
      WorkspaceMenuEntryId.Members,
    ]) {
      expect(capabilities[entry].status).toBe(
        WorkspaceMenuCapabilityStatus.Ready
      );
    }
  });

  test("the switcher entries follow the standing that decides the body", () => {
    identity.organization = null;
    identity.organizationLoaded = false;
    identity.user = null;
    identity.userLoaded = false;

    const pending = readAdapter().capabilities;
    expect(pending[WorkspaceMenuEntryId.SwitchWorkspace].status).toBe(
      WorkspaceMenuCapabilityStatus.Pending
    );
    expect(pending[WorkspaceMenuEntryId.CreateWorkspace].status).toBe(
      WorkspaceMenuCapabilityStatus.Pending
    );

    identity.organizationLoaded = true;
    identity.userLoaded = true;
    const errored = readAdapter().capabilities;
    expect(errored[WorkspaceMenuEntryId.SwitchWorkspace]).toMatchObject({
      reason: WorkspaceMenuCapabilityReason.ReadFailed,
      status: WorkspaceMenuCapabilityStatus.Error,
    });
    expect(errored[WorkspaceMenuEntryId.CreateWorkspace]).toMatchObject({
      reason: WorkspaceMenuCapabilityReason.ReadFailed,
      status: WorkspaceMenuCapabilityStatus.Error,
    });

    identity.organizationLoaded = false;
    identity.userLoaded = false;
    expect(readAdapter().capabilities[WorkspaceMenuEntryId.LogOut].status).toBe(
      WorkspaceMenuCapabilityStatus.Ready
    );
  });

  test("a settled organization keeps both switcher entries Ready", () => {
    const { capabilities } = readAdapter();

    for (const entry of [
      WorkspaceMenuEntryId.SwitchWorkspace,
      WorkspaceMenuEntryId.CreateWorkspace,
    ]) {
      expect(capabilities[entry].status).toBe(
        WorkspaceMenuCapabilityStatus.Ready
      );
    }
  });

  test("a local_trusted slug wins over a Clerk read that never settles", () => {
    identity.organization = null;
    identity.organizationLoaded = false;
    identity.user = null;
    identity.userLoaded = false;
    routeParams.current = { orgSlug: LOCAL_TRUSTED_ORG_SLUG };

    const wrapper = ({ children }: { children: ReactNode }) => (
      <LocalTrustedIdentityProvider identity={LOCAL_TRUSTED_IDENTITY}>
        <AuthAdapterProvider
          adapter={createStaticAuthAdapter({
            orgId: LOCAL_TRUSTED_ORG_ID,
            userId: LOCAL_TRUSTED_USER_ID,
          })}
        >
          {children}
        </AuthAdapterProvider>
      </LocalTrustedIdentityProvider>
    );

    const { capabilities } = readAdapter(true, wrapper);

    for (const entry of [
      WorkspaceMenuEntryId.Settings,
      WorkspaceMenuEntryId.Members,
    ]) {
      expect(capabilities[entry].status).toBe(
        WorkspaceMenuCapabilityStatus.Ready
      );
    }
    identity.organizationLoaded = false;
    expect(
      readAdapter().capabilities[WorkspaceMenuEntryId.Settings].status
    ).toBe(WorkspaceMenuCapabilityStatus.Pending);
  });
});
