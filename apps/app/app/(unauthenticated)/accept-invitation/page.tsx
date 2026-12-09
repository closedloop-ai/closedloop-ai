import {
  ACCEPT_INVITATION_QUERY_PARAMS,
  ticketStatusAwaitingAuth,
} from "@repo/api/src/types/accept-invitation";
import type { Metadata } from "next";
import { AcceptInvitationClient } from "./accept-invitation-client";

// The ticket is a credential, so it is never sent on as a referrer.
export const metadata: Metadata = { referrer: "no-referrer" };

export default async function AcceptInvitationPage({
  searchParams,
}: {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const read = (name: string) => {
    const value = params[name];
    return typeof value === "string" ? value : null;
  };
  const status = read(ACCEPT_INVITATION_QUERY_PARAMS.clerkStatus);
  const invitedOrganizationId = read(
    ACCEPT_INVITATION_QUERY_PARAMS.invitedOrganizationId
  );

  return (
    <AcceptInvitationClient
      arrivedFromInvitation={Boolean(
        status ??
          invitedOrganizationId ??
          read(ACCEPT_INVITATION_QUERY_PARAMS.accepted)
      )}
      invitedOrganizationId={invitedOrganizationId}
      ticket={read(ACCEPT_INVITATION_QUERY_PARAMS.clerkTicket)}
      // From the status alone: Clerk strips the ticket from the URL before it
      // activates the new session, and the page re-renders in between. The
      // embed has to survive that; its own redirect carries no status.
      ticketStatus={ticketStatusAwaitingAuth(status)}
    />
  );
}
