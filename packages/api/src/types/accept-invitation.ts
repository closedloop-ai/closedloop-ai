/**
 * The invitation accept route (ISS-15033): where an emailed organization
 * invitation lands. `apps/api` puts it on the invitation, `apps/app` serves it.
 */

export const ACCEPT_INVITATION_PATHNAME = "/accept-invitation";

/** Query params on the accept route. The `__clerk_*` two are appended by Clerk. */
export const ACCEPT_INVITATION_QUERY_PARAMS = {
  invitedOrganizationId: "invited_org",
  accepted: "accepted",
  clerkStatus: "__clerk_status",
  clerkTicket: "__clerk_ticket",
} as const;

/** Clerk's `__clerk_status` values. */
export const ClerkTicketStatus = {
  SignIn: "sign_in",
  SignUp: "sign_up",
  Complete: "complete",
} as const;
export type ClerkTicketStatus =
  (typeof ClerkTicketStatus)[keyof typeof ClerkTicketStatus];

/** The `__clerk_status` values that still have a sign-in or sign-up ahead. */
export function ticketStatusAwaitingAuth(
  status: string | null | undefined
): ClerkTicketStatus | null {
  return status === ClerkTicketStatus.SignIn ||
    status === ClerkTicketStatus.SignUp
    ? status
    : null;
}

/** Whether the query carries a ticket that still has to be signed in or up with. */
export function ticketAwaitingAuth(query: {
  ticket: string | null | undefined;
  status: string | null | undefined;
}): ClerkTicketStatus | null {
  return query.ticket ? ticketStatusAwaitingAuth(query.status) : null;
}

export function buildAcceptInvitationUrl(
  appUrl: string,
  clerkOrganizationId: string
): string {
  const url = new URL(ACCEPT_INVITATION_PATHNAME, appUrl);
  url.searchParams.set(
    ACCEPT_INVITATION_QUERY_PARAMS.invitedOrganizationId,
    clerkOrganizationId
  );
  return url.toString();
}
