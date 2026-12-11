import { describe, expect, it, vi } from "vitest";
import {
  LOCAL_TRUSTED_EMAIL_ADDRESS_ID,
  LOCAL_TRUSTED_ORG_ID,
  LOCAL_TRUSTED_ORG_SLUG,
  LOCAL_TRUSTED_USER_EMAIL,
  LOCAL_TRUSTED_USER_FIRST_NAME,
  LOCAL_TRUSTED_USER_FULL_NAME,
  LOCAL_TRUSTED_USER_ID,
  LOCAL_TRUSTED_USER_LAST_NAME,
  LOCAL_TRUSTED_USERNAME,
  type LocalTrustedIdentity,
} from "../auth-mode";

vi.mock("@clerk/nextjs", () => ({
  useUser: () => {
    throw new Error("Clerk's hook must not run in this suite");
  },
}));

const SEEDED_IDENTITY: LocalTrustedIdentity = {
  orgId: "org_seed_sandbox",
  orgSlug: "seed-sandbox",
  userId: "user_seed_sandbox",
};

const CLERK_SIGNED_OUT = {
  isLoaded: true,
  isSignedIn: false,
  user: null,
} as const;

const CLERK_LOADING = {
  isLoaded: false,
  isSignedIn: undefined,
  user: undefined,
} as const;

describe("resolveLocalTrustedUser", () => {
  it("returns Clerk's own result untouched on a real deployment", async () => {
    const { resolveLocalTrustedUser } = await import("../local-trusted-client");

    expect(resolveLocalTrustedUser(CLERK_SIGNED_OUT, null)).toBe(
      CLERK_SIGNED_OUT
    );
    expect(resolveLocalTrustedUser(CLERK_LOADING, null)).toBe(CLERK_LOADING);
  });

  it("reports a settled, signed-in synthetic user while Clerk is still loading", async () => {
    const { resolveLocalTrustedUser } = await import("../local-trusted-client");

    const result = resolveLocalTrustedUser(CLERK_LOADING, SEEDED_IDENTITY);

    expect(result.isLoaded).toBe(true);
    expect(result.isSignedIn).toBe(true);
    expect(result.user?.id).toBe(SEEDED_IDENTITY.userId);
    expect(result.user?.id).not.toBe(LOCAL_TRUSTED_USER_ID);
  });

  it("carries the fields this repo's useUser consumers dereference", async () => {
    const { resolveLocalTrustedUser } = await import("../local-trusted-client");

    const user = resolveLocalTrustedUser(CLERK_LOADING, SEEDED_IDENTITY).user;

    expect(user?.primaryEmailAddress?.emailAddress).toBe(
      LOCAL_TRUSTED_USER_EMAIL
    );
    expect(user?.emailAddresses.at(0)?.emailAddress).toBe(
      LOCAL_TRUSTED_USER_EMAIL
    );
    expect(user?.primaryEmailAddressId).toBe(LOCAL_TRUSTED_EMAIL_ADDRESS_ID);
    expect(user?.firstName).toBe(LOCAL_TRUSTED_USER_FIRST_NAME);
    expect(user?.lastName).toBe(LOCAL_TRUSTED_USER_LAST_NAME);
    expect(user?.fullName).toBe(LOCAL_TRUSTED_USER_FULL_NAME);
    expect(user?.username).toBe(LOCAL_TRUSTED_USERNAME);
    expect(user?.imageUrl).toBe("");
    expect(user?.externalAccounts).toEqual([]);
  });

  it("reports the same person the server's currentUser() does", async () => {
    const { resolveLocalTrustedUser } = await import("../local-trusted-client");
    const { buildLocalTrustedUser } = await import("../local-trusted-session");

    const defaultIdentity: LocalTrustedIdentity = {
      orgId: LOCAL_TRUSTED_ORG_ID,
      orgSlug: LOCAL_TRUSTED_ORG_SLUG,
      userId: LOCAL_TRUSTED_USER_ID,
    };
    const client = resolveLocalTrustedUser(CLERK_LOADING, defaultIdentity).user;
    const server = buildLocalTrustedUser();

    expect({
      firstName: client?.firstName,
      fullName: client?.fullName,
      hasImage: client?.hasImage,
      id: client?.id,
      imageUrl: client?.imageUrl,
      lastName: client?.lastName,
      primaryEmail: client?.emailAddresses.at(0)?.emailAddress,
      primaryEmailAddressId: client?.primaryEmailAddressId,
      username: client?.username,
    }).toEqual({
      firstName: server.firstName,
      fullName: server.fullName,
      hasImage: server.hasImage,
      id: server.id,
      imageUrl: server.imageUrl,
      lastName: server.lastName,
      primaryEmail: server.emailAddresses.at(0)?.emailAddress,
      primaryEmailAddressId: server.primaryEmailAddressId,
      username: server.username,
    });
  });

  it("shows the person a vibe stack names, keeping the synthetic id", async () => {
    const { resolveLocalTrustedUser } = await import("../local-trusted-client");

    const user = resolveLocalTrustedUser(CLERK_LOADING, {
      orgId: LOCAL_TRUSTED_ORG_ID,
      orgSlug: "acme-co",
      userId: LOCAL_TRUSTED_USER_ID,
      orgName: "Acme Co",
      userEmail: "maya.okafor@closedloop.ai",
      userFirstName: "Maya",
      userLastName: "Okafor",
    }).user;

    expect(user?.id).toBe(LOCAL_TRUSTED_USER_ID);
    expect(user?.primaryEmailAddress?.emailAddress).toBe(
      "maya.okafor@closedloop.ai"
    );
    expect(user?.firstName).toBe("Maya");
    expect(user?.lastName).toBe("Okafor");
    expect(user?.fullName).toBe("Maya Okafor");
  });
});
