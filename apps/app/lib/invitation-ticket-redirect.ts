import {
  ACCEPT_INVITATION_PATHNAME,
  ACCEPT_INVITATION_QUERY_PARAMS,
  ticketAwaitingAuth,
} from "@repo/api/src/types/accept-invitation";

/**
 * The entries an invitation already sent, with no accept-route redirect, can
 * land on. Exact paths: Clerk's own multi-step routes sit below them.
 */
const TICKET_ENTRY_PATHNAMES: readonly string[] = ["/", "/sign-in", "/sign-up"];

/**
 * The accept-route URL for a ticket that arrived on another entry (ISS-15033),
 * or `null`. Left there, a signed-in browser keeps its current session and the
 * ticket is dropped.
 */
export function buildInvitationTicketRedirectUrl(url: URL): URL | null {
  const awaiting = ticketAwaitingAuth({
    ticket: url.searchParams.get(ACCEPT_INVITATION_QUERY_PARAMS.clerkTicket),
    status: url.searchParams.get(ACCEPT_INVITATION_QUERY_PARAMS.clerkStatus),
  });
  if (!(awaiting && TICKET_ENTRY_PATHNAMES.includes(url.pathname))) {
    return null;
  }
  const target = new URL(url);
  target.pathname = ACCEPT_INVITATION_PATHNAME;
  return target;
}
