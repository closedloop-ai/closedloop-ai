import { ClerkTicketStatus } from "@repo/api/src/types/accept-invitation";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AcceptInvitationClient } from "../accept-invitation-client";

const mocks = vi.hoisted(() => ({
  auth: { isLoaded: true, isSignedIn: false },
  setActive: vi.fn(),
  signOut: vi.fn(),
  user: null as null | {
    organizationMemberships: {
      createdAt: Date;
      organization: { id: string };
    }[];
  },
}));

vi.mock("@repo/auth/client", () => ({
  useAuth: () => mocks.auth,
  useClerk: () => ({ setActive: mocks.setActive, signOut: mocks.signOut }),
  useUser: () => ({ user: mocks.user }),
}));

vi.mock("@repo/auth/components/sign-in", () => ({
  SignIn: ({ forceRedirectUrl }: { forceRedirectUrl: string }) => (
    <div data-redirect={forceRedirectUrl} data-testid="sign-in" />
  ),
}));

vi.mock("@repo/auth/components/sign-up", () => ({
  SignUp: ({ forceRedirectUrl }: { forceRedirectUrl: string }) => (
    <div data-redirect={forceRedirectUrl} data-testid="sign-up" />
  ),
}));

const replace = vi.fn();

beforeEach(() => {
  mocks.auth = { isLoaded: true, isSignedIn: false };
  mocks.user = null;
  mocks.setActive.mockReset().mockResolvedValue(undefined);
  mocks.signOut.mockReset().mockResolvedValue(undefined);
  replace.mockReset();
  globalThis.sessionStorage.clear();
  vi.stubGlobal("location", {
    href: "https://app.test/accept-invitation?__clerk_ticket=t",
    replace,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function ticketRoute(
  ticketStatus: ClerkTicketStatus,
  ticket: string | null = "ticket.signature"
) {
  return (
    <AcceptInvitationClient
      arrivedFromInvitation
      invitedOrganizationId="org_invited"
      ticket={ticket}
      ticketStatus={ticketStatus}
    />
  );
}

describe("AcceptInvitationClient with a ticket", () => {
  it("ends a cached session before offering the invitation sign-in", async () => {
    mocks.auth = { isLoaded: true, isSignedIn: true };
    const view = render(ticketRoute(ClerkTicketStatus.SignIn));

    await waitFor(() =>
      expect(mocks.signOut).toHaveBeenCalledWith({
        redirectUrl: "https://app.test/accept-invitation?__clerk_ticket=t",
      })
    );
    expect(screen.queryByTestId("sign-in")).toBeNull();

    mocks.auth = { isLoaded: true, isSignedIn: false };
    view.rerender(ticketRoute(ClerkTicketStatus.SignIn));

    expect(screen.getByTestId("sign-in").dataset.redirect).toBe(
      "/accept-invitation?invited_org=org_invited"
    );
  });

  it("does not sign out the session the invitation sign-in creates", () => {
    const view = render(ticketRoute(ClerkTicketStatus.SignIn));

    mocks.auth = { isLoaded: true, isSignedIn: true };
    view.rerender(ticketRoute(ClerkTicketStatus.SignIn));

    expect(mocks.signOut).not.toHaveBeenCalled();
    expect(screen.getByTestId("sign-in")).toBeDefined();
  });

  it("keeps the embed when the page re-renders without the stripped ticket", () => {
    const view = render(ticketRoute(ClerkTicketStatus.SignIn));

    view.rerender(ticketRoute(ClerkTicketStatus.SignIn, null));

    expect(screen.getByTestId("sign-in")).toBeDefined();
    expect(replace).not.toHaveBeenCalled();
  });

  it.each([
    ["with the same ticket", "ticket.signature"],
    ["after the ticket was stripped", null],
  ])(
    "does not sign out the invitee on a fresh load %s",
    async (_label, ticket) => {
      render(ticketRoute(ClerkTicketStatus.SignUp)).unmount();

      mocks.auth = { isLoaded: true, isSignedIn: true };
      render(ticketRoute(ClerkTicketStatus.SignUp, ticket));

      await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
      expect(mocks.signOut).not.toHaveBeenCalled();
      expect(mocks.setActive).toHaveBeenCalledWith({
        organization: "org_invited",
      });
    }
  );

  it("offers no embed while sign-out is still settling", () => {
    mocks.auth = { isLoaded: true, isSignedIn: true };
    const view = render(ticketRoute(ClerkTicketStatus.SignIn));

    mocks.auth = { isLoaded: false, isSignedIn: false };
    view.rerender(ticketRoute(ClerkTicketStatus.SignIn));

    expect(screen.queryByTestId("sign-in")).toBeNull();
  });

  it("offers sign-up to an invitee with no account", () => {
    render(ticketRoute(ClerkTicketStatus.SignUp));

    expect(screen.getByTestId("sign-up")).toBeDefined();
    expect(screen.queryByTestId("sign-in")).toBeNull();
  });

  it("decides nothing until Clerk has loaded", () => {
    mocks.auth = { isLoaded: false, isSignedIn: false };
    render(ticketRoute(ClerkTicketStatus.SignIn));

    expect(mocks.signOut).not.toHaveBeenCalled();
    expect(screen.queryByTestId("sign-in")).toBeNull();
  });
});

describe("AcceptInvitationClient once signed in", () => {
  beforeEach(() => {
    mocks.auth = { isLoaded: true, isSignedIn: true };
    mocks.user = {
      organizationMemberships: [
        { createdAt: new Date("2026-01-01"), organization: { id: "org_old" } },
        { createdAt: new Date("2026-02-01"), organization: { id: "org_new" } },
      ],
    };
  });

  it.each([
    ["the invited organization", "org_invited", "org_invited"],
    ["the newest membership when none is named", null, "org_new"],
  ])("activates %s, then opens the app", async (_label, invited, expected) => {
    render(
      <AcceptInvitationClient
        arrivedFromInvitation
        invitedOrganizationId={invited}
        ticket={null}
        ticketStatus={null}
      />
    );

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    expect(mocks.setActive).toHaveBeenCalledWith({ organization: expected });
  });

  it("changes no organization for a visit that is not from an invitation", async () => {
    render(
      <AcceptInvitationClient
        arrivedFromInvitation={false}
        invitedOrganizationId={null}
        ticket={null}
        ticketStatus={null}
      />
    );

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    expect(mocks.setActive).not.toHaveBeenCalled();
  });
});
