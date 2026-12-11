import type { LocalTrustedIdentity } from "@repo/auth/auth-mode";
import { LOCAL_TRUSTED_USER_EMAIL } from "@repo/auth/auth-mode";
import { LocalTrustedIdentityProvider } from "@repo/auth/local-trusted-client";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useActorEmail } from "@/hooks/use-actor-email";

const mockUseClerkUser = vi.fn();
vi.mock("@clerk/nextjs", () => ({
  useUser: () => mockUseClerkUser(),
}));

const CLERK_EMAIL = "dana@acme-corp.com";
const SYNTHETIC_IDENTITY: LocalTrustedIdentity = {
  orgId: "org_seed_sandbox",
  orgSlug: "seed-sandbox",
  userId: "user_seed_sandbox",
};

afterEach(() => {
  cleanup();
  mockUseClerkUser.mockReset();
});

describe("useActorEmail", () => {
  it("answers the synthetic address, settled, when the local_trusted identity is present", () => {
    expect(renderActorEmail({ isLoaded: false }, SYNTHETIC_IDENTITY)).toEqual({
      email: LOCAL_TRUSTED_USER_EMAIL,
      isLoaded: true,
    });
  });

  it("answers Clerk's address on a real deployment", () => {
    expect(renderActorEmail({ isLoaded: true, email: CLERK_EMAIL })).toEqual({
      email: CLERK_EMAIL,
      isLoaded: true,
    });
  });

  it("reports a signed-out Clerk viewer as having no address", () => {
    expect(renderActorEmail({ isLoaded: true })).toEqual({
      email: null,
      isLoaded: true,
    });
  });
});

function Probe() {
  const { email, isLoaded } = useActorEmail();
  return (
    <output data-testid="actor">{JSON.stringify({ email, isLoaded })}</output>
  );
}

function renderActorEmail(
  clerk: { isLoaded: boolean; email?: string },
  identity: LocalTrustedIdentity | null = null
): { email: string | null; isLoaded: boolean } {
  mockUseClerkUser.mockReturnValue({
    isLoaded: clerk.isLoaded,
    isSignedIn: clerk.isLoaded ? Boolean(clerk.email) : undefined,
    user: clerk.email
      ? { primaryEmailAddress: { emailAddress: clerk.email } }
      : null,
  });
  render(
    <LocalTrustedIdentityProvider identity={identity}>
      <Probe />
    </LocalTrustedIdentityProvider>
  );
  return JSON.parse(screen.getByTestId("actor").textContent ?? "");
}
