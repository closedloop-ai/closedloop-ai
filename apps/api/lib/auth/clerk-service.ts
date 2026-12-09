import "server-only";

import type {
  BrowserSession,
  BrowserSessionActivity,
} from "@repo/api/src/types/browser-session";
import { isLocalTrustedAuthActive } from "@repo/auth/auth-mode";
import { clerkClient } from "@repo/auth/server";
import { BoundedMap } from "@repo/lib/bounded-map";
import { localTrustedClerkService } from "./local-trusted-clerk-service";

export type ClerkOrganization = {
  id: string;
  name: string;
  slug: string | null;
  imageUrl: string | null;
};

export type ClerkUser = {
  id: string;
  createdAt?: number;
  email: string;
  firstName: string | null;
  lastName: string | null;
  imageUrl: string | null;
  phoneNumber: string | null;
};

export const ClerkInvitationStatus = {
  Pending: "pending",
  Accepted: "accepted",
  Revoked: "revoked",
  Expired: "expired",
} as const;

export type ClerkInvitationStatus =
  (typeof ClerkInvitationStatus)[keyof typeof ClerkInvitationStatus];

export type ClerkOrganizationMembership = {
  id: string;
  userId: string | null;
  role: string;
  identifier: string | null;
  firstName: string | null;
  lastName: string | null;
  imageUrl: string | null;
  createdAt: number;
  updatedAt: number;
};

export type ClerkOrganizationInvitation = {
  id: string;
  emailAddress: string;
  role: string;
  status?: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
};

export type ClerkUserOrganizationMembership = {
  organizationId: string;
  organizationName: string;
  role: string;
};

export type ClerkPage<T> = {
  data: T[];
  totalCount: number;
};

export const clerkService = {
  async createOrganization(params: {
    name: string;
    slug: string;
    createdBy: string;
  }): Promise<ClerkOrganization> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.createOrganization();
    }
    const client = await clerkClient();
    const org = await client.organizations.createOrganization(params);
    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      imageUrl: org.imageUrl ?? null,
    };
  },

  async userHasOrganization(userId: string): Promise<boolean> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.userHasOrganization();
    }
    const client = await clerkClient();
    const memberships = await client.users.getOrganizationMembershipList({
      userId,
      limit: 1,
    });
    return memberships.totalCount > 0;
  },

  async findUserOrganizationBySlug(
    userId: string,
    slug: string
  ): Promise<ClerkOrganization | null> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.findUserOrganizationBySlug();
    }
    const client = await clerkClient();
    const memberships = await client.users.getOrganizationMembershipList({
      userId,
      limit: 100,
    });
    const organization = memberships.data
      .map((membership) => membership.organization)
      .find((candidate) => candidate.slug === slug);
    return organization
      ? {
          id: organization.id,
          name: organization.name,
          slug: organization.slug,
          imageUrl: organization.imageUrl ?? null,
        }
      : null;
  },

  async getOrganization(organizationId: string): Promise<ClerkOrganization> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.getOrganization(organizationId);
    }
    const client = await clerkClient();
    const org = await client.organizations.getOrganization({
      organizationId,
    });

    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      imageUrl: org.imageUrl ?? null,
    };
  },

  async updateOrganization(
    organizationId: string,
    data: { slug?: string; name?: string }
  ): Promise<ClerkOrganization> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.updateOrganization();
    }
    const client = await clerkClient();
    const org = await client.organizations.updateOrganization(organizationId, {
      ...(data.slug !== undefined && { slug: data.slug }),
      ...(data.name !== undefined && { name: data.name }),
    });

    return {
      id: org.id,
      name: org.name,
      slug: org.slug,
      imageUrl: org.imageUrl ?? null,
    };
  },

  async getUser(userId: string): Promise<ClerkUser> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.getUser(userId);
    }
    const client = await clerkClient();
    const user = await client.users.getUser(userId);

    const primaryEmail = user.emailAddresses.find(
      (email: { id: string; emailAddress: string }) =>
        email.id === user.primaryEmailAddressId
    );

    if (!primaryEmail) {
      throw new Error("User has no primary email address");
    }

    const primaryPhone = user.phoneNumbers.find(
      (phone: { id: string; phoneNumber: string }) =>
        phone.id === user.primaryPhoneNumberId
    );

    return {
      id: user.id,
      email: primaryEmail.emailAddress,
      createdAt: user.createdAt,
      firstName: user.firstName,
      lastName: user.lastName,
      imageUrl: user.imageUrl,
      phoneNumber: primaryPhone?.phoneNumber ?? null,
    };
  },

  async createOrganizationInvitation(params: {
    organizationId: string;
    emailAddress: string;
    role: string;
    inviterUserId: string;
    redirectUrl: string;
  }): Promise<{ id: string }> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.createOrganizationInvitation();
    }
    const client = await clerkClient();
    const invitation = await client.organizations.createOrganizationInvitation({
      organizationId: params.organizationId,
      emailAddress: params.emailAddress,
      role: params.role,
      inviterUserId: params.inviterUserId,
      redirectUrl: params.redirectUrl,
    });

    return { id: invitation.id };
  },

  async getUserExternalAccountProviders(userId: string): Promise<string[]> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.getUserExternalAccountProviders(
        userId
      );
    }
    return await memoizedExternalAccountProviders(userId);
  },

  async findUserIdsByEmail(email: string): Promise<string[]> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.findUserIdsByEmail(email);
    }
    const client = await clerkClient();
    const page = await client.users.getUserList({
      emailAddress: [email],
      limit: 2,
    });
    return page.data.map((user) => user.id);
  },

  async listUserOrganizationMemberships(
    userId: string
  ): Promise<ClerkUserOrganizationMembership[]> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.listUserOrganizationMemberships(
        userId
      );
    }
    const client = await clerkClient();
    const memberships: ClerkUserOrganizationMembership[] = [];
    let offset = 0;
    while (true) {
      const page = await client.users.getOrganizationMembershipList({
        userId,
        limit: USER_ORGANIZATION_MEMBERSHIP_LIMIT,
        offset,
      });
      memberships.push(
        ...page.data.map((membership) => ({
          organizationId: membership.organization.id,
          organizationName: membership.organization.name,
          role: membership.role,
        }))
      );
      if (memberships.length >= page.totalCount) {
        return memberships;
      }
      if (page.data.length === 0) {
        throw new Error(
          "Clerk returned an incomplete organization membership page"
        );
      }
      offset += page.data.length;
    }
  },

  async getLastActiveOrganizationId(
    userId: string
  ): Promise<string | undefined> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.getLastActiveOrganizationId(userId);
    }
    const client = await clerkClient();
    let latest: { orgId: string; lastActiveAt: number } | undefined;
    let offset = 0;
    let seen = 0;
    while (true) {
      const page = await client.sessions.getSessionList({
        userId,
        limit: USER_SESSION_PAGE_LIMIT,
        offset,
      });
      for (const session of page.data) {
        const orgId = session.lastActiveOrganizationId;
        if (orgId && (!latest || session.lastActiveAt > latest.lastActiveAt)) {
          latest = { orgId, lastActiveAt: session.lastActiveAt };
        }
      }
      seen += page.data.length;
      if (seen >= page.totalCount) {
        return latest?.orgId;
      }
      if (page.data.length === 0) {
        throw new Error("Clerk returned an incomplete session page");
      }
      offset += page.data.length;
    }
  },

  async getOrganizationMembershipRole(
    organizationId: string,
    userId: string
  ): Promise<string | null> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.getOrganizationMembershipRole(
        organizationId,
        userId
      );
    }
    const client = await clerkClient();
    const memberships =
      await client.organizations.getOrganizationMembershipList({
        organizationId,
        userId: [userId],
        limit: 1,
      });

    const membership = memberships.data[0];

    if (!membership) {
      return null;
    }

    return membership.role;
  },

  async listOrganizationMemberships(params: {
    organizationId: string;
    limit: number;
    offset: number;
  }): Promise<ClerkPage<ClerkOrganizationMembership>> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.listOrganizationMemberships(params);
    }
    const client = await clerkClient();
    const page = await client.organizations.getOrganizationMembershipList({
      organizationId: params.organizationId,
      limit: params.limit,
      offset: params.offset,
    });

    return {
      data: page.data.map(toClerkOrganizationMembership),
      totalCount: page.totalCount,
    };
  },

  async listOrganizationInvitations(params: {
    organizationId: string;
    limit: number;
    offset: number;
    status?: ClerkInvitationStatus[];
  }): Promise<ClerkPage<ClerkOrganizationInvitation>> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.listOrganizationInvitations();
    }
    const client = await clerkClient();
    const page = await client.organizations.getOrganizationInvitationList({
      organizationId: params.organizationId,
      limit: params.limit,
      offset: params.offset,
      ...(params.status !== undefined && { status: params.status }),
    });

    return {
      data: page.data.map(toClerkOrganizationInvitation),
      totalCount: page.totalCount,
    };
  },

  async getOrganizationInvitation(params: {
    organizationId: string;
    invitationId: string;
  }): Promise<ClerkOrganizationInvitation> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.getOrganizationInvitation(params);
    }
    const client = await clerkClient();
    const invitation = await client.organizations.getOrganizationInvitation({
      organizationId: params.organizationId,
      invitationId: params.invitationId,
    });

    return toClerkOrganizationInvitation(invitation);
  },

  async revokeOrganizationInvitation(params: {
    organizationId: string;
    invitationId: string;
    requestingUserId: string;
  }): Promise<ClerkOrganizationInvitation> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.revokeOrganizationInvitation();
    }
    const client = await clerkClient();
    const invitation = await client.organizations.revokeOrganizationInvitation({
      organizationId: params.organizationId,
      invitationId: params.invitationId,
      requestingUserId: params.requestingUserId,
    });

    return toClerkOrganizationInvitation(invitation);
  },

  async updateOrganizationMembership(params: {
    organizationId: string;
    userId: string;
    role: string;
  }): Promise<ClerkOrganizationMembership> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.updateOrganizationMembership();
    }
    const client = await clerkClient();
    const membership = await client.organizations.updateOrganizationMembership({
      organizationId: params.organizationId,
      userId: params.userId,
      role: params.role,
    });

    return toClerkOrganizationMembership(membership);
  },

  async deleteOrganizationMembership(params: {
    organizationId: string;
    userId: string;
  }): Promise<ClerkOrganizationMembership> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.deleteOrganizationMembership();
    }
    const client = await clerkClient();
    const membership = await client.organizations.deleteOrganizationMembership({
      organizationId: params.organizationId,
      userId: params.userId,
    });

    return toClerkOrganizationMembership(membership);
  },

  async listUserBrowserSessions(params: {
    userId: string;
    limit: number;
    offset: number;
    userAgent?: string;
  }): Promise<{
    sessions: Omit<BrowserSession, "isCurrentSession">[];
    totalCount: number;
  }> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.listUserBrowserSessions(params);
    }
    const client = await clerkClient();
    const page = await client.sessions.getSessionList({
      userId: params.userId,
      status: "active",
      limit: params.limit,
      offset: params.offset,
    });

    return {
      sessions: page.data.map(toBrowserSessionRow),
      totalCount: page.totalCount,
    };
  },

  async getBrowserSessionOwner(
    sessionId: string
  ): Promise<{ userId: string } | null> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.getBrowserSessionOwner(sessionId);
    }
    const client = await clerkClient();
    try {
      const session = await client.sessions.getSession(sessionId);
      return { userId: session.userId };
    } catch (error) {
      if (isClerkNotFound(error)) {
        return null;
      }
      throw error;
    }
  },

  async revokeBrowserSession(sessionId: string): Promise<void> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.revokeBrowserSession();
    }
    const client = await clerkClient();
    try {
      await client.sessions.revokeSession(sessionId);
    } catch (error) {
      if (isClerkNotFound(error)) {
        return;
      }
      throw error;
    }
  },

  async updateOrganizationLogo(params: {
    organizationId: string;
    uploaderUserId: string;
    file: File;
  }): Promise<void> {
    if (isLocalTrustedAuthActive()) {
      return await localTrustedClerkService.updateOrganizationLogo();
    }
    const client = await clerkClient();
    await client.organizations.updateOrganizationLogo(params.organizationId, {
      file: params.file,
      uploaderUserId: params.uploaderUserId,
    });
  },
};

export function isClerkNotFound(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "status" in error &&
    (error as { status: unknown }).status === 404
  );
}

function activityField<T>(value: T | null | undefined): T | undefined {
  if (value === null || value === undefined) {
    return undefined;
  }
  if (typeof value === "string" && value.trim() === "") {
    return undefined;
  }
  return value;
}

function toBrowserSessionRow(session: {
  id: string;
  lastActiveAt: number;
  expireAt: number;
  latestActivity?: {
    browserName?: string;
    browserVersion?: string;
    deviceType?: string;
    isMobile?: boolean;
    city?: string;
    country?: string;
  } | null;
}): Omit<BrowserSession, "isCurrentSession"> {
  const raw = session.latestActivity;
  let activity: BrowserSessionActivity | null = null;

  if (raw) {
    activity = {
      ...(activityField(raw.browserName) !== undefined && {
        browserName: raw.browserName,
      }),
      ...(activityField(raw.browserVersion) !== undefined && {
        browserVersion: raw.browserVersion,
      }),
      ...(activityField(raw.deviceType) !== undefined && {
        deviceType: raw.deviceType,
      }),
      ...(activityField(raw.isMobile) !== undefined && {
        isMobile: raw.isMobile,
      }),
      ...(activityField(raw.city) !== undefined && { city: raw.city }),
      ...(activityField(raw.country) !== undefined && { country: raw.country }),
    };
  }

  return {
    id: session.id,
    lastActiveAt: new Date(session.lastActiveAt).toISOString(),
    expireAt: new Date(session.expireAt).toISOString(),
    activity,
  };
}

function toClerkOrganizationMembership(membership: {
  id: string;
  role: string;
  createdAt: number;
  updatedAt: number;
  publicUserData?: {
    userId: string;
    identifier: string;
    firstName: string | null;
    lastName: string | null;
    imageUrl: string;
  } | null;
}): ClerkOrganizationMembership {
  const publicUserData = membership.publicUserData ?? null;

  return {
    id: membership.id,
    userId: publicUserData?.userId ?? null,
    role: membership.role,
    identifier: publicUserData?.identifier ?? null,
    firstName: publicUserData?.firstName ?? null,
    lastName: publicUserData?.lastName ?? null,
    imageUrl: publicUserData?.imageUrl ?? null,
    createdAt: membership.createdAt,
    updatedAt: membership.updatedAt,
  };
}

function toClerkOrganizationInvitation(invitation: {
  id: string;
  emailAddress: string;
  role: string;
  status?: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
}): ClerkOrganizationInvitation {
  return {
    id: invitation.id,
    emailAddress: invitation.emailAddress,
    role: invitation.role,
    ...(invitation.status !== undefined && { status: invitation.status }),
    createdAt: invitation.createdAt,
    updatedAt: invitation.updatedAt,
    expiresAt: invitation.expiresAt,
  };
}

const EXTERNAL_ACCOUNT_PROVIDERS_TTL_MS = 60_000;

const EXTERNAL_ACCOUNT_PROVIDERS_MAX_USERS = 1000;

type ExternalAccountProvidersEntry = {
  providers: Promise<string[]>;
  expiresAt: number;
};

const externalAccountProvidersMemo = new BoundedMap<
  string,
  ExternalAccountProvidersEntry
>(EXTERNAL_ACCOUNT_PROVIDERS_MAX_USERS);

export function invalidateUserExternalAccountProviders(userId: string): void {
  externalAccountProvidersMemo.delete(userId);
}

async function memoizedExternalAccountProviders(
  userId: string
): Promise<string[]> {
  const live = externalAccountProvidersMemo.get(userId);
  if (live && live.expiresAt > Date.now()) {
    return await live.providers;
  }

  const providers = fetchExternalAccountProviders(userId);
  const entry: ExternalAccountProvidersEntry = {
    providers,
    expiresAt: Date.now() + EXTERNAL_ACCOUNT_PROVIDERS_TTL_MS,
  };
  externalAccountProvidersMemo.set(userId, entry);
  providers.catch(() => {
    if (externalAccountProvidersMemo.get(userId) === entry) {
      externalAccountProvidersMemo.delete(userId);
    }
  });

  return await providers;
}

async function fetchExternalAccountProviders(
  userId: string
): Promise<string[]> {
  const client = await clerkClient();
  const user = await client.users.getUser(userId);
  return user.externalAccounts.map((account) => account.provider);
}

const USER_ORGANIZATION_MEMBERSHIP_LIMIT = 100;
const USER_SESSION_PAGE_LIMIT = 100;
