"use client";

import {
  ACCEPT_INVITATION_PATHNAME,
  ACCEPT_INVITATION_QUERY_PARAMS,
  ClerkTicketStatus,
} from "@repo/api/src/types/accept-invitation";
import { useAuth, useClerk, useUser } from "@repo/auth/client";
import { SignIn } from "@repo/auth/components/sign-in";
import { SignUp } from "@repo/auth/components/sign-up";
import { useEffect, useRef, useState } from "react";

/**
 * Where an emailed organization invitation lands (ISS-15033).
 *
 * With a ticket still to be used, a session already in the browser is ended
 * first (operator ruling, Saffi Hingorani: "Sign out automatically") and
 * Clerk's own embed then signs the invitee in or up with the ticket. Without
 * one, the invited organization is made active and opened.
 */
export function AcceptInvitationClient({
  arrivedFromInvitation,
  invitedOrganizationId,
  ticket,
  ticketStatus,
}: {
  readonly arrivedFromInvitation: boolean;
  readonly invitedOrganizationId: string | null;
  readonly ticket: string | null;
  readonly ticketStatus: ClerkTicketStatus | null;
}) {
  if (ticketStatus) {
    return (
      <AcceptInvitationTicket
        invitedOrganizationId={invitedOrganizationId}
        ticket={ticket}
        ticketStatus={ticketStatus}
      />
    );
  }
  return (
    <OpenInvitedOrganization
      arrivedFromInvitation={arrivedFromInvitation}
      invitedOrganizationId={invitedOrganizationId}
    />
  );
}

const TicketStep = {
  Deciding: "deciding",
  SigningOut: "signing-out",
  Embed: "embed",
  Open: "open",
} as const;
type TicketStep = (typeof TicketStep)[keyof typeof TicketStep];

function AcceptInvitationTicket({
  invitedOrganizationId,
  ticket,
  ticketStatus,
}: {
  readonly invitedOrganizationId: string | null;
  readonly ticket: string | null;
  readonly ticketStatus: ClerkTicketStatus;
}) {
  // A pending session (an unfinished Clerk task) is still someone's session.
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const { signOut } = useClerk();
  // The ticket as this page was opened; Clerk strips it from the URL later.
  const [openedTicket] = useState(ticket);
  const [step, setStep] = useState<TicketStep>(TicketStep.Deciding);
  const [signOutError, setSignOutError] = useState<unknown>(null);
  const signOutStarted = useRef(false);

  // Each move happens once: the embed signs the invitee in, and deciding again
  // then would sign out the very session it just made.
  if (step === TicketStep.Deciding && isLoaded) {
    setStep(firstTicketStep(Boolean(isSignedIn), openedTicket));
  } else if (
    step === TicketStep.SigningOut &&
    isLoaded &&
    isSignedIn === false
  ) {
    setStep(TicketStep.Embed);
  }

  useEffect(() => {
    if (step === TicketStep.Embed && openedTicket) {
      rememberOfferedTicket(openedTicket);
    }
    if (step !== TicketStep.SigningOut || signOutStarted.current) {
      return;
    }
    signOutStarted.current = true;
    signOut({ redirectUrl: globalThis.location.href }).catch(setSignOutError);
  }, [openedTicket, signOut, step]);

  if (signOutError) {
    throw signOutError;
  }
  if (step === TicketStep.Open) {
    return (
      <OpenInvitedOrganization
        arrivedFromInvitation
        invitedOrganizationId={invitedOrganizationId}
      />
    );
  }
  if (step !== TicketStep.Embed) {
    return null;
  }

  const completionUrl = buildCompletionPath(invitedOrganizationId);
  return ticketStatus === ClerkTicketStatus.SignUp ? (
    <SignUp
      forceRedirectUrl={completionUrl}
      routing="hash"
      signInForceRedirectUrl={completionUrl}
    />
  ) : (
    <SignIn
      forceRedirectUrl={completionUrl}
      routing="hash"
      signUpForceRedirectUrl={completionUrl}
    />
  );
}

/**
 * A session is only someone else's on the first visit with a ticket. Once this
 * tab has offered the sign-in for it, a signed-in return (the OAuth callback,
 * a reload, Back) is the invitee's own session.
 */
function firstTicketStep(
  isSignedIn: boolean,
  ticket: string | null
): TicketStep {
  if (!isSignedIn) {
    return TicketStep.Embed;
  }
  return ticket && !wasTicketOffered(ticket)
    ? TicketStep.SigningOut
    : TicketStep.Open;
}

function OpenInvitedOrganization({
  arrivedFromInvitation,
  invitedOrganizationId,
}: {
  readonly arrivedFromInvitation: boolean;
  readonly invitedOrganizationId: string | null;
}) {
  const { isLoaded, isSignedIn } = useAuth({ treatPendingAsSignedOut: false });
  const { setActive } = useClerk();
  const { user } = useUser();
  const [openError, setOpenError] = useState<unknown>(null);
  const started = useRef(false);
  // An invitation sent without the accept-route redirect names no
  // organization; the membership it just created is the newest one.
  const organizationId = arrivedFromInvitation
    ? (invitedOrganizationId ?? newestOrganizationId(user))
    : null;

  useEffect(() => {
    if (!isLoaded || started.current) {
      return;
    }
    started.current = true;
    const open = async () => {
      if (isSignedIn && organizationId) {
        await setActive({ organization: organizationId });
      }
      globalThis.location.replace("/");
    };
    open().catch(setOpenError);
  }, [isLoaded, isSignedIn, organizationId, setActive]);

  if (openError) {
    throw openError;
  }
  return null;
}

function buildCompletionPath(invitedOrganizationId: string | null): string {
  const params = new URLSearchParams(
    invitedOrganizationId
      ? {
          [ACCEPT_INVITATION_QUERY_PARAMS.invitedOrganizationId]:
            invitedOrganizationId,
        }
      : { [ACCEPT_INVITATION_QUERY_PARAMS.accepted]: "1" }
  );
  return `${ACCEPT_INVITATION_PATHNAME}?${params.toString()}`;
}

function newestOrganizationId(
  user: ReturnType<typeof useUser>["user"]
): string | null {
  let newest: { createdAt: Date; organization: { id: string } } | null = null;
  for (const membership of user?.organizationMemberships ?? []) {
    if (!newest || membership.createdAt > newest.createdAt) {
      newest = membership;
    }
  }
  return newest?.organization.id ?? null;
}

const OFFERED_TICKET_STORAGE_KEY = "closedloop.invitation-ticket";
/** Enough of the signature to tell tickets apart without storing one. */
const OFFERED_TICKET_MARK_LENGTH = 24;

function rememberOfferedTicket(ticket: string): void {
  try {
    globalThis.sessionStorage.setItem(
      OFFERED_TICKET_STORAGE_KEY,
      ticket.slice(-OFFERED_TICKET_MARK_LENGTH)
    );
  } catch {
    // Storage refused: a later return signs out again, as a first visit does.
  }
}

function wasTicketOffered(ticket: string): boolean {
  try {
    return (
      globalThis.sessionStorage.getItem(OFFERED_TICKET_STORAGE_KEY) ===
      ticket.slice(-OFFERED_TICKET_MARK_LENGTH)
    );
  } catch {
    return false;
  }
}
