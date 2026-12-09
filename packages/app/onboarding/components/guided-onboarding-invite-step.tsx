"use client";

import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { PersonAvatar } from "@repo/design-system/components/ui/person-avatar";
import { CheckIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, useState } from "react";
import { MultiEmailInviteField } from "../../organizations/components/multi-email-invite-field";
import { formatNumber } from "../../shared/lib/format-utils";
import {
  type OnboardingInviteOutcome,
  OnboardingInviteStatus,
  type OnboardingMemberPreview,
  type OnboardingOrganizationMembers,
} from "./guided-onboarding-data";
import {
  GuidedOnboardingBackButton,
  GuidedOnboardingPrimaryPlaceholder,
  GuidedOnboardingStepLayout,
} from "./guided-onboarding-step-layout";
import type { GuidedOnboardingPhaseSource } from "./guided-onboarding-types";

export function GuidedOnboardingInviteStep({
  annotation,
  brand,
  inviteOutcome,
  invitedEmails,
  members,
  onBack,
  onContinue,
  onInvite,
  onSkip,
}: {
  annotation?: ReactNode;
  brand: ReactNode;
  inviteOutcome?: OnboardingInviteOutcome;
  invitedEmails: readonly string[];
  members: OnboardingOrganizationMembers;
  onBack?: () => void;
  onContinue: () => void;
  onInvite: (emails: readonly string[]) => void;
  onSkip: () => void;
}) {
  const knownMembers = members.status === "known" ? members : null;
  const invitationsSent = invitedEmails.length > 0;
  const showRoster = Boolean(
    knownMembers && knownMembers.count > 0 && !invitationsSent
  );
  const [sentEmails, setSentEmails] = useState<readonly string[] | null>(null);
  const {
    canContinue,
    composerHidden,
    confirmation,
    pending,
    submissionError,
  } = resolveInviteState(inviteOutcome, sentEmails, invitationsSent);

  const renderStep = (fields?: ReactNode, submitButton?: ReactNode) => (
    <GuidedOnboardingStepLayout
      annotation={annotation}
      body={
        <>
          {showRoster && knownMembers ? (
            <InviteStepRoster
              count={knownMembers.count}
              preview={knownMembers.preview}
            />
          ) : null}
          {confirmation ? (
            <Alert
              className="mt-7 min-h-48 content-center"
              variant={confirmation.variant}
            >
              {confirmation.variant === "success" ? <CheckIcon /> : null}
              <AlertTitle>{confirmation.title}</AlertTitle>
              <AlertDescription>{confirmation.description}</AlertDescription>
            </Alert>
          ) : null}
          {!confirmation && invitationsSent ? (
            <div className="mt-8 space-y-3 border-y py-5">
              {invitedEmails.map((email) => (
                <div className="flex items-center gap-2 text-sm" key={email}>
                  <CheckIcon className="size-4 text-success" />
                  <span>{email}</span>
                </div>
              ))}
            </div>
          ) : null}
          {fields ? <div className="mt-7">{fields}</div> : null}
        </>
      }
      brand={brand}
      description={getInviteDescription(members, invitationsSent)}
      eyebrow={getInviteEyebrow(members, showRoster, invitationsSent)}
      fitContent
      footer={
        <>
          <GuidedOnboardingBackButton
            className="w-full sm:w-40"
            onBack={onBack}
          />
          {canContinue ? (
            <Button
              className="w-full sm:w-40"
              onClick={onContinue}
              size="lg"
              type="button"
            >
              Continue
            </Button>
          ) : (
            <GuidedOnboardingPrimaryPlaceholder className="w-full sm:w-40" />
          )}
        </>
      }
      persistentActions={
        submitButton ? (
          <div className="pt-3">
            {submitButton}
            <div className="mt-3 flex justify-center">
              <Button
                className="h-auto px-2 py-1 text-muted-foreground text-xs hover:text-foreground"
                disabled={pending}
                onClick={onSkip}
                size="sm"
                type="button"
                variant="ghost"
              >
                Skip for now
              </Button>
            </div>
          </div>
        ) : null
      }
      title={
        invitationsSent ? "Invitations sent" : "Invite people you build with"
      }
    />
  );

  return (
    <MultiEmailInviteField
      onSubmit={(emails) => {
        // Emit the invite request in the same tick the confirmation is shown.
        // Deferring it behind a presentation timer let an unmount cancel the
        // request while "N emails sent" stayed on screen. Pacing belongs to
        // the host's onInvite (ISS-11670).
        setSentEmails(emails);
        onInvite(emails);
      }}
      pending={pending}
      submissionError={submissionError}
    >
      {(fields, submitButton) =>
        composerHidden ? renderStep() : renderStep(fields, submitButton)
      }
    </MultiEmailInviteField>
  );
}

function getInviteDescription(
  members: OnboardingOrganizationMembers,
  invitationsSent: boolean
): string {
  if (invitationsSent) {
    return "Your teammates have been invited. You can invite more people later.";
  }
  if (members.status === "unknown") {
    return INVITE_PITCH_WITHOUT_COUNT;
  }
  if (members.count === 0) {
    return FIRST_MEMBER_INVITE_PITCH;
  }
  const people = members.count === 1 ? "person" : "people";
  return `${formatNumber(members.count)} ${people} at your company already ${members.count === 1 ? "uses" : "use"} Closedloop. Invite anyone missing so your team can learn from the same playbook.`;
}

const INVITE_PITCH_WITHOUT_COUNT =
  "Teams learn agentic coding faster together. Invite people you trust to compare workflows and share what works.";

const FIRST_MEMBER_INVITE_PITCH =
  "You're the first in your company to use Closedloop. Invite your team so you can all build and learn from the same playbook.";

function getInviteEyebrow(
  members: OnboardingOrganizationMembers,
  showRoster: boolean,
  invitationsSent: boolean
): string {
  if (showRoster) {
    return "Your team is already here";
  }
  if (!invitationsSent && members.status === "known" && members.count === 0) {
    return "Invite your team";
  }
  return "Build together";
}

function resolveInviteState(
  inviteOutcome: OnboardingInviteOutcome | undefined,
  sentEmails: readonly string[] | null,
  invitationsSent: boolean
): {
  canContinue: boolean;
  composerHidden: boolean;
  confirmation: InviteConfirmation | null;
  pending: boolean;
  submissionError: string | undefined;
} {
  const confirmation = inviteOutcome
    ? describeInviteOutcome(inviteOutcome)
    : describeOptimisticSend(sentEmails);
  return {
    canContinue: invitationsSent || Boolean(confirmation),
    composerHidden: Boolean(confirmation) || invitationsSent,
    confirmation,
    pending: inviteOutcome?.status === OnboardingInviteStatus.Pending,
    submissionError:
      inviteOutcome?.status === OnboardingInviteStatus.Failed
        ? inviteOutcome.message
        : undefined,
  };
}

function describeInviteOutcome(
  outcome: OnboardingInviteOutcome
): InviteConfirmation | null {
  switch (outcome.status) {
    case OnboardingInviteStatus.Idle:
    case OnboardingInviteStatus.Pending:
    case OnboardingInviteStatus.Failed:
      return null;
    case OnboardingInviteStatus.Sent:
      return {
        description: "Invitations are on their way. Continuing setup.",
        title: `${outcome.invited} ${pluralizeInvitation(outcome.invited)} ${INVITE_SENT_WORD}`,
        variant: "success",
      };
    case OnboardingInviteStatus.Partial:
      return {
        description: describePartial(outcome.alreadyMember, outcome.failed),
        title: `${outcome.invited} ${pluralizeInvitation(outcome.invited)} ${INVITE_SENT_WORD}`,
        variant: "warning",
      };
    case OnboardingInviteStatus.AlreadyMember:
      return {
        description:
          "Everyone you listed is already in your organization or has an invitation waiting.",
        title: "No new invitations needed",
        variant: "info",
      };
    default:
      return assertNoUnhandledOutcome(outcome);
  }
}

function assertNoUnhandledOutcome(outcome: never): never {
  throw new Error(
    `Unhandled onboarding invite outcome: ${JSON.stringify(outcome)}`
  );
}

function describeOptimisticSend(
  sentEmails: readonly string[] | null
): InviteConfirmation | null {
  if (!sentEmails) {
    return null;
  }
  return {
    description: "Invitations are on their way. Continuing setup.",
    title: `${sentEmails.length} ${sentEmails.length === 1 ? "email" : "emails"} ${INVITE_SENT_WORD}`,
    variant: "success",
  };
}

function describePartial(alreadyMember: number, failed: number): string {
  const notes: string[] = [];
  if (alreadyMember > 0) {
    notes.push(`${alreadyMember} already in your organization`);
  }
  if (failed > 0) {
    notes.push(`${failed} could not be sent`);
  }
  const guidance = failed > 0 ? " You can try those again later." : "";
  return `${notes.join(", ")}.${guidance}`;
}

function pluralizeInvitation(count: number): string {
  return count === 1 ? "invitation" : "invitations";
}

type InviteConfirmation = {
  description: string;
  title: string;
  variant: "info" | "success" | "warning";
};

function InviteStepRoster({
  count,
  preview,
}: {
  count: number;
  preview: readonly OnboardingMemberPreview[];
}) {
  const remaining = count - preview.length;
  return (
    <div className="mt-5 flex flex-wrap items-center gap-2 text-sm">
      {preview.map((member) => (
        <div
          className="flex items-center gap-2 rounded-full border bg-muted/20 py-1.5 pr-3 pl-1.5"
          key={member.id}
        >
          <PersonAvatar
            avatarUrl={member.avatarUrl}
            className="size-7"
            decorative
            fallbackClassName="font-semibold text-xs"
            initials={member.initials}
            name={member.name}
          />
          <span className="font-medium">{member.name}</span>
        </div>
      ))}
      {remaining > 0 ? (
        <span className="text-muted-foreground">
          +{formatNumber(remaining)} more from your company
        </span>
      ) : null}
    </div>
  );
}

export function selectInviteStepProps(
  source: GuidedOnboardingPhaseSource
): ComponentProps<typeof GuidedOnboardingInviteStep> {
  const onContinue = source.onContinueFromInvites ?? source.onComplete;
  return {
    annotation: source.annotations[OnboardingPhase.InviteTeam],
    brand: source.brand,
    inviteOutcome: source.inviteOutcome,
    invitedEmails: source.invitedEmails,
    members: source.members,
    onBack: source.onBack,
    onContinue,
    onInvite: source.onInviteTeam ?? onContinue,
    onSkip: source.onSkipInvites ?? onContinue,
  };
}

export const INVITE_SENT_WORD = "sent";
