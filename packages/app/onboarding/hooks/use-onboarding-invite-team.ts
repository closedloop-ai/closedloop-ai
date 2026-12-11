"use client";

import {
  InviteMemberStatus,
  OrgInviteRole,
} from "@repo/api/src/types/onboarding";
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { useInviteMembers } from "../../organizations/hooks/use-organizations";
import {
  IDLE_INVITE_OUTCOME,
  type OnboardingInviteOutcome,
  OnboardingInviteStatus,
} from "../components/guided-onboarding-data";
import {
  failedInviteOutcome,
  foldInviteOutcome,
} from "../lib/onboarding-invite-outcome";

export function useOnboardingInviteTeam(identity: string | null): {
  invite: (emails: readonly string[]) => Promise<void>;
  invitedEmails: readonly string[];
  outcome: OnboardingInviteOutcome;
} {
  const inviteMembers = useInviteMembers();
  const [evidence, setEvidence] = useState<InviteEvidence>(() =>
    emptyInviteEvidence(identity)
  );
  const identityRef = useRef(identity);
  useLayoutEffect(() => {
    identityRef.current = identity;
    setEvidence((current) =>
      current.identity === identity ? current : emptyInviteEvidence(identity)
    );
  }, [identity]);

  const invite = useCallback(
    async (emails: readonly string[]) => {
      const sentFor = identity;
      const record = (
        update: (current: InviteEvidence) => InviteEvidence
      ): void => {
        if (identityRef.current !== sentFor) {
          return;
        }
        setEvidence((current) =>
          update(
            current.identity === sentFor
              ? current
              : emptyInviteEvidence(sentFor)
          )
        );
      };
      record((current) => ({ ...current, outcome: PENDING_INVITE_OUTCOME }));
      try {
        const response = await inviteMembers.mutateAsync({
          emailAddresses: [...emails],
          role: OrgInviteRole.Member,
        });
        const outcomeOfSend = foldInviteOutcome(response);
        const invitedNow =
          outcomeOfSend.status === OnboardingInviteStatus.Sent ||
          outcomeOfSend.status === OnboardingInviteStatus.Partial
            ? (response.results ?? [])
                .filter(
                  (result) => result.status === InviteMemberStatus.Invited
                )
                .map((result) => result.email)
            : [];
        record((current) => ({
          ...current,
          invitedEmails: [
            ...new Set([...current.invitedEmails, ...invitedNow]),
          ],
          outcome: outcomeOfSend,
        }));
      } catch (error) {
        record((current) => ({
          ...current,
          outcome: failedInviteOutcome(
            error instanceof Error ? error.message : undefined
          ),
        }));
      }
    },
    [identity, inviteMembers]
  );

  const current =
    evidence.identity === identity ? evidence : NO_INVITE_EVIDENCE;
  return {
    invite,
    invitedEmails: current.invitedEmails,
    outcome: current.outcome,
  };
}

const PENDING_INVITE_OUTCOME: OnboardingInviteOutcome = {
  status: OnboardingInviteStatus.Pending,
};

type InviteEvidence = {
  identity: string | null;
  invitedEmails: readonly string[];
  outcome: OnboardingInviteOutcome;
};

const NO_INVITE_EVIDENCE: InviteEvidence = {
  identity: null,
  invitedEmails: [],
  outcome: IDLE_INVITE_OUTCOME,
};

function emptyInviteEvidence(identity: string | null): InviteEvidence {
  return { ...NO_INVITE_EVIDENCE, identity };
}
