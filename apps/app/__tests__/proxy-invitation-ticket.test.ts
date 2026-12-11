/**
 * ISS-15033: an invitation ticket that lands on another entry reaches the accept
 * route with its query intact, signed in or not.
 */

import {
  ACCEPT_INVITATION_PATHNAME,
  ClerkTicketStatus,
} from "@repo/api/src/types/accept-invitation";
import { NextRequest, type NextResponse } from "next/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@repo/auth/proxy", () => ({
  authMiddleware: (handler: ProxyHandler) => handler,
}));

import proxy from "../proxy";

type AuthState = { userId: string | null; orgSlug?: string | null };

type ProxyHandler = (
  auth: () => Promise<AuthState>,
  request: NextRequest
) => Promise<NextResponse>;

const APP_ORIGIN = "https://app.closedloop.ai";
const runProxy = proxy as unknown as ProxyHandler;

const signedOut = () => Promise.resolve({ userId: null, orgSlug: null });
const signedIn = () =>
  Promise.resolve({ userId: "user_123", orgSlug: "cached-org" });

function ticketSearch(status: string): string {
  return `?__clerk_ticket=ticket.abc&__clerk_status=${status}`;
}

describe("apps/app/proxy.ts — invitation tickets", () => {
  it.each(["/", "/sign-in", "/sign-up"])(
    "forwards a ticket on %s to the accept route",
    async (pathname) => {
      const search = ticketSearch(ClerkTicketStatus.SignIn);

      for (const auth of [signedIn, signedOut]) {
        const response = await runProxy(
          auth,
          new NextRequest(`${APP_ORIGIN}${pathname}${search}`)
        );

        expect(response.headers.get("location")).toBe(
          `${APP_ORIGIN}${ACCEPT_INVITATION_PATHNAME}${search}`
        );
      }
    }
  );

  it.each([
    [
      "a completed ticket",
      `/sign-in${ticketSearch(ClerkTicketStatus.Complete)}`,
    ],
    ["a ticket with no status", "/sign-in?__clerk_ticket=ticket.abc"],
    [
      "another path",
      `/sign-up/continue${ticketSearch(ClerkTicketStatus.SignUp)}`,
    ],
    [
      "the accept route itself",
      `${ACCEPT_INVITATION_PATHNAME}${ticketSearch(ClerkTicketStatus.SignIn)}`,
    ],
  ])("leaves %s where it is", async (_label, path) => {
    const response = await runProxy(
      signedOut,
      new NextRequest(`${APP_ORIGIN}${path}`)
    );

    expect(response.headers.get("location")).toBeNull();
  });
});
