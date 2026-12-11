"use client";

import { OnboardingCtaId } from "@repo/api/src/types/onboarding-analytics";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import {
  Alert,
  AlertDescription,
  AlertTitle,
} from "@repo/design-system/components/ui/alert";
import { Button } from "@repo/design-system/components/ui/button";
import { DialogDescription } from "@repo/design-system/components/ui/dialog";
import { EmptyState } from "@repo/design-system/components/ui/empty-state";
import { Skeleton } from "@repo/design-system/components/ui/skeleton";
import {
  AlertCircle,
  Building2Icon,
  Loader2Icon,
  PlusIcon,
} from "lucide-react";
import { type ComponentProps, type ReactNode, useId, useState } from "react";
import { useOnboardingCtaAnalytics } from "../hooks/use-onboarding-analytics";
import { createOrganizationReadyEvent } from "../lib/guided-onboarding-events";
import type {
  OnboardingAccount,
  OnboardingJoinableOrganization,
  OnboardingOrganizationJoin,
  OnboardingPendingOrganizationInvitation,
} from "./guided-onboarding-data";
import {
  createOrganizationSlug,
  GuidedOnboardingOrganizationFields,
  isGeneratedOrganizationSlug,
  isSubmittableOrganizationSlug,
  submittedOrganizationSlug,
} from "./guided-onboarding-organization-fields";
import {
  GUIDED_ONBOARDING_STEP_BODY_CLASS,
  GUIDED_ONBOARDING_STEP_FOOTER_CLASS,
  GUIDED_ONBOARDING_STEP_SCROLL_CLASS,
  GuidedOnboardingBackButton,
  GuidedOnboardingPhaseHeading,
  GuidedOnboardingPrimaryPlaceholder,
} from "./guided-onboarding-step-layout";
import type { GuidedOnboardingPhaseSource } from "./guided-onboarding-types";
import { ONBOARDING_RETRY_COPY } from "./onboarding-retry-copy";

export function GuidedOnboardingChooseOrganizationStep({
  account,
  brand,
  existingOrganizationLogo,
  joinableOrganization,
  joinError,
  joining,
  onBack,
  onContinue,
  onCreateNew,
  onJoin,
  onRename,
  onRetryLookup,
  onSignOut,
  organizationChosen,
  organizationSlug = "",
  pendingOrganizationInvitation,
  privacyHref,
  renameError = null,
  renaming = false,
  termsHref,
}: {
  account: OnboardingAccount;
  brand: ReactNode;
  existingOrganizationLogo?: ReactNode;
  joinableOrganization: OnboardingJoinableOrganization;
  /**
   * An invitation to another organization the account holds while one is
   * already active. Offered through the same Join row, beside the active
   * organization, so the invitation stays reachable (ISS-15004, PRD-856 R10.3).
   */
  pendingOrganizationInvitation?: OnboardingPendingOrganizationInvitation;
  joinError?: string | null;
  joining?: boolean;
  onBack?: () => void;
  onContinue: () => void;
  onCreateNew?: () => void;
  onJoin?: (join: OnboardingOrganizationJoin) => void;

  onRename?: (organization: { name: string; slug: string }) => void;

  onRetryLookup?: () => void;
  onSignOut?: () => void;
  organizationChosen: boolean;

  organizationSlug?: string;
  privacyHref: string;

  renameError?: string | null;

  renaming?: boolean;
  termsHref: string;
}) {
  const { captureCtaClick } = useOnboardingCtaAnalytics();
  const activeOrganizationName =
    joinableOrganization.status === "available"
      ? joinableOrganization.name
      : "";

  const [editedName, setEditedName] = useState<string | null>(null);
  const [editedSlug, setEditedSlug] = useState<string | null>(null);
  const [slugEdited, setSlugEdited] = useState(false);
  const name = editedName ?? activeOrganizationName;
  const chosenSlug = isGeneratedOrganizationSlug(organizationSlug)
    ? ""
    : organizationSlug;

  const slug =
    editedSlug ??
    (chosenSlug ||
      createOrganizationSlug(activeOrganizationName) ||
      organizationSlug);

  const naming =
    Boolean(onRename) &&
    organizationChosen &&
    joinableOrganization.status === "available";
  const savedName = name.trim();

  const savedSlug = submittedOrganizationSlug(slug);

  const slugUnchanged = savedSlug === organizationSlug;
  const nameUnchanged = savedName === activeOrganizationName && slugUnchanged;
  const canSaveName =
    savedName.length > 0 &&
    (slugUnchanged || isSubmittableOrganizationSlug(slug));
  const submitNaming = () => {
    if (renaming) {
      return;
    }
    if (nameUnchanged) {
      onContinue();
      return;
    }
    if (canSaveName) {
      onRename?.({ name: savedName, slug: savedSlug });
    }
  };
  return (
    <div className={GUIDED_ONBOARDING_STEP_BODY_CLASS}>
      <div className={GUIDED_ONBOARDING_STEP_SCROLL_CLASS}>
        <div className="h-7 w-fit">{brand}</div>
        <div className="mx-auto mt-14 w-full max-w-md">
          {naming && renameError !== null ? (
            <Alert className="mb-4" variant="error">
              <AlertCircle />
              <AlertDescription>{renameError}</AlertDescription>
            </Alert>
          ) : null}
          <section className="overflow-hidden rounded-xl border bg-background shadow-sm">
            <GuidedOnboardingPhaseHeading className="border-b px-6 py-7 text-center font-semibold text-2xl tracking-tight">
              Choose an organization
            </GuidedOnboardingPhaseHeading>
            <DialogDescription className="sr-only">
              {organizationChosen
                ? "Review your selected organization or create a new one."
                : "Choose an organization available to this account or create a new one."}
            </DialogDescription>
            {naming ? (
              <EditableOrganizationRow
                logo={existingOrganizationLogo}
                name={name}
                onNameChange={(nextName) => {
                  setEditedName(nextName);

                  if (!(slugEdited || chosenSlug)) {
                    setEditedSlug(
                      createOrganizationSlug(nextName) || organizationSlug
                    );
                  }
                }}
                onSlugChange={(nextSlug) => {
                  setSlugEdited(true);
                  setEditedSlug(nextSlug);
                }}
                onSubmit={submitNaming}
                slug={slug}
              />
            ) : (
              <JoinableOrganizationRow
                joining={joining === true}
                logo={existingOrganizationLogo}
                onJoin={onJoin}
                onRetryLookup={onRetryLookup}
                organization={joinableOrganization}
                organizationChosen={organizationChosen}
              />
            )}
            {}
            {pendingOrganizationInvitation ? (
              <JoinableOrganizationRow
                joining={joining === true}
                onJoin={onJoin}
                onRetryLookup={onRetryLookup}
                organization={{
                  join: pendingOrganizationInvitation.join,
                  name: pendingOrganizationInvitation.name,
                  status: "available",
                }}
                organizationChosen={false}
              />
            ) : null}
            {(!naming || pendingOrganizationInvitation) && joinError ? (
              <Alert
                className="rounded-none border-0 border-border border-b px-5 py-3"
                variant="error"
              >
                <AlertCircle />
                <AlertDescription>{joinError}</AlertDescription>
              </Alert>
            ) : null}
            <CreateOrganizationRow onCreateNew={onCreateNew} />
          </section>
          <div className="mt-4 flex items-center gap-3 px-5 text-muted-foreground text-sm">
            <span className="min-w-0 flex-1 truncate">
              {account.status === "signed-in"
                ? `Signed in as ${account.email}`
                : "Signed in"}
            </span>
            {onSignOut ? (
              <button
                className="shrink-0 font-medium text-foreground hover:underline"
                onClick={() => {
                  captureCtaClick({
                    ctaId: OnboardingCtaId.SignOut,
                    step: OnboardingPhase.ChooseOrganization,
                  });
                  onSignOut();
                }}
                type="button"
              >
                Sign out
              </button>
            ) : null}
          </div>
          <div className="mt-5 flex justify-center gap-4 border-t pt-5 text-muted-foreground text-xs">
            <a
              className="hover:text-foreground"
              href={privacyHref}
              onClick={() =>
                captureCtaClick({
                  ctaId: OnboardingCtaId.PrivacyPolicy,
                  step: OnboardingPhase.ChooseOrganization,
                })
              }
              rel="noreferrer"
              target="_blank"
            >
              Privacy
            </a>
            <a
              className="hover:text-foreground"
              href={termsHref}
              onClick={() =>
                captureCtaClick({
                  ctaId: OnboardingCtaId.Terms,
                  step: OnboardingPhase.ChooseOrganization,
                })
              }
              rel="noreferrer"
              target="_blank"
            >
              Terms
            </a>
          </div>
        </div>
      </div>
      <div className={GUIDED_ONBOARDING_STEP_FOOTER_CLASS}>
        <GuidedOnboardingBackButton
          disabled={naming && renaming}
          onBack={onBack}
        />
        <ChooseOrganizationPrimaryAction
          canSaveName={canSaveName}
          naming={naming}
          onContinue={onContinue}
          onSaveName={submitNaming}
          organizationChosen={organizationChosen}
          renaming={renaming}
        />
      </div>
    </div>
  );
}

function JoinableOrganizationRow({
  joining,
  logo,
  onJoin,
  onRetryLookup,
  organization,
  organizationChosen,
}: {
  joining: boolean;
  logo?: ReactNode;
  onJoin?: (join: OnboardingOrganizationJoin) => void;
  onRetryLookup?: () => void;
  organization: OnboardingJoinableOrganization;
  organizationChosen: boolean;
}) {
  if (organization.status === "unknown") {
    return (
      <div className="flex items-center gap-4 border-b px-5 py-4" role="status">
        <Skeleton className="size-10 shrink-0 rounded-lg" />
        <Skeleton className="h-4 w-40" />
        <span className="sr-only">
          {CHOOSE_ORGANIZATION_LOOKUP_PENDING_COPY.announcement}
        </span>
      </div>
    );
  }

  if (organization.status === "unavailable") {
    return (
      <JoinableLookupUnavailableRow
        onRetry={onRetryLookup}
        retrying={organization.lookupRetrying === true}
      />
    );
  }

  if (organization.status === "none") {
    return (
      <div className="border-b">
        <EmptyState
          description={CHOOSE_ORGANIZATION_LOOKUP_NONE_COPY.description}
          icon={Building2Icon}
          size="compact"
          title={CHOOSE_ORGANIZATION_LOOKUP_NONE_COPY.title}
        />
      </div>
    );
  }

  const joinTarget = organization.join;
  const canJoin = Boolean(joinTarget && onJoin);
  return (
    <>
      <div className="flex items-center gap-4 border-b px-5 py-4">
        {logo}
        <span className="font-medium text-sm">{organization.name}</span>
        <JoinableOrganizationAction
          canJoin={canJoin}
          joining={joining}
          onJoin={() => {
            if (joinTarget && onJoin) {
              onJoin(joinTarget);
            }
          }}
          organizationChosen={organizationChosen}
        />
      </div>
      {organization.partialLookupFailure === true ? (
        <JoinableLookupPartialFailureRow
          onRetry={onRetryLookup}
          retrying={organization.lookupRetrying === true}
        />
      ) : null}
    </>
  );
}

function JoinableOrganizationAction({
  canJoin,
  joining,
  onJoin,
  organizationChosen,
}: {
  canJoin: boolean;
  joining: boolean;
  onJoin: () => void;
  organizationChosen: boolean;
}) {
  if (organizationChosen) {
    return (
      <Button
        className="ml-auto"
        disabled
        size="sm"
        type="button"
        variant="outline"
      >
        Selected
      </Button>
    );
  }
  if (!canJoin) {
    return null;
  }

  return (
    <Button
      aria-busy={joining}
      aria-disabled={joining}
      className="ml-auto aria-disabled:opacity-50"
      onClick={joining ? undefined : onJoin}
      size="sm"
      type="button"
      variant="outline"
    >
      {joining ? <Loader2Icon className="animate-spin" /> : null}
      {joining ? "Joining…" : "Join"}
    </Button>
  );
}

export function selectChooseOrganizationStepProps(
  source: GuidedOnboardingPhaseSource
): ComponentProps<typeof GuidedOnboardingChooseOrganizationStep> {
  return {
    account: source.account,
    brand: source.brand,
    existingOrganizationLogo: source.existingOrganizationLogo,
    joinableOrganization: source.joinableOrganization,
    joinError: source.organizationJoinError,
    joining: source.organizationJoining,
    onBack: source.onBack,
    onContinue: () => {
      if (source.onContinueFromOrganization) {
        source.onContinueFromOrganization(createOrganizationReadyEvent());
        return;
      }
      source.onComplete();
    },
    onCreateNew: source.onStartCreateOrganization,
    onJoin: source.onJoinOrganization,
    onRename: source.onRenameOrganization
      ? (organization) =>
          source.onRenameOrganization?.(
            organization,
            createOrganizationReadyEvent()
          )
      : undefined,
    onRetryLookup: source.onRetryJoinableOrganizationLookup,
    onSignOut: source.onSignOut,
    organizationChosen: source.organizationChosen,
    organizationSlug: source.organizationSlug,
    pendingOrganizationInvitation: source.pendingOrganizationInvitation,
    privacyHref: source.privacyHref,
    renameError: source.organizationRenameError,
    renaming: source.organizationRenaming,
    termsHref: source.termsHref,
  };
}

function EditableOrganizationRow({
  logo,
  name,
  onNameChange,
  onSlugChange,
  onSubmit,
  slug,
}: {
  logo?: ReactNode;
  name: string;
  onNameChange: (name: string) => void;
  onSlugChange: (slug: string) => void;
  onSubmit: () => void;
  slug: string;
}) {
  return (
    <div className="border-b px-6 py-6">
      <div className="flex items-start gap-4">
        {logo}
        <form
          className="grid min-w-0 flex-1 gap-5"
          onSubmit={(event) => {
            event.preventDefault();
            onSubmit();
          }}
        >
          <GuidedOnboardingOrganizationFields
            name={name}
            nameInputId="chosen-organization-name"
            onNameChange={onNameChange}
            onSlugChange={onSlugChange}
            slug={slug}
            slugInputId="chosen-organization-slug"
          />
        </form>
      </div>
    </div>
  );
}

function ChooseOrganizationPrimaryAction({
  canSaveName,
  naming,
  onContinue,
  onSaveName,
  organizationChosen,
  renaming,
}: {
  canSaveName: boolean;
  naming: boolean;
  onContinue: () => void;
  onSaveName: () => void;
  organizationChosen: boolean;
  renaming: boolean;
}) {
  if (!organizationChosen) {
    return <GuidedOnboardingPrimaryPlaceholder />;
  }
  return (
    <Button
      aria-busy={naming ? renaming : undefined}
      className="w-full sm:w-56"
      disabled={naming && !(canSaveName && !renaming)}
      onClick={naming ? onSaveName : onContinue}
      size="lg"
      type="button"
    >
      {naming && renaming ? <Loader2Icon className="animate-spin" /> : null}
      Continue
    </Button>
  );
}

function CreateOrganizationRow({ onCreateNew }: { onCreateNew?: () => void }) {
  if (!onCreateNew) {
    return null;
  }
  return (
    <button
      className="flex w-full items-center gap-4 px-5 py-4 text-left text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
      onClick={onCreateNew}
      type="button"
    >
      <span className="flex size-7 items-center justify-center rounded-full border border-muted-foreground border-dashed">
        <PlusIcon className="size-4" />
      </span>
      <span className="font-medium text-sm">Create new organization</span>
    </button>
  );
}

export const CHOOSE_ORGANIZATION_LOOKUP_FAILURE_SENTENCE =
  "We couldn't check for organizations to join.";

export const CHOOSE_ORGANIZATION_LOOKUP_UNAVAILABLE_COPY = {
  title: CHOOSE_ORGANIZATION_LOOKUP_FAILURE_SENTENCE,
  description: "Retry, or reload if this keeps happening.",
  retryLabel: ONBOARDING_RETRY_COPY.retryLabel,
  retryingLabel: ONBOARDING_RETRY_COPY.retryingLabel,
} as const;

function JoinableLookupUnavailableRow({
  onRetry,
  retrying = false,
}: {
  onRetry?: () => void;
  retrying?: boolean;
}) {
  const titleId = useId();
  const copy = CHOOSE_ORGANIZATION_LOOKUP_UNAVAILABLE_COPY;
  return (
    <Alert
      aria-labelledby={titleId}
      className="rounded-none border-0 border-border border-b px-5 py-4"
      variant="error"
    >
      <AlertCircle />
      <AlertTitle id={titleId}>{copy.title}</AlertTitle>
      <AlertDescription>
        <p>{copy.description}</p>
        {onRetry ? (
          <Button
            aria-busy={retrying}
            aria-disabled={retrying}
            className="mt-3 aria-disabled:opacity-50"
            onClick={retrying ? undefined : onRetry}
            size="sm"
            type="button"
            variant="outline"
          >
            {retrying ? <Loader2Icon className="animate-spin" /> : null}
            {retrying ? copy.retryingLabel : copy.retryLabel}
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

export const CHOOSE_ORGANIZATION_LOOKUP_PARTIAL_COPY = {
  description: CHOOSE_ORGANIZATION_LOOKUP_FAILURE_SENTENCE,
  retryLabel: ONBOARDING_RETRY_COPY.retryLabel,
  retryingLabel: ONBOARDING_RETRY_COPY.retryingLabel,
} as const;

function JoinableLookupPartialFailureRow({
  onRetry,
  retrying = false,
}: {
  onRetry?: () => void;
  retrying?: boolean;
}) {
  const copy = CHOOSE_ORGANIZATION_LOOKUP_PARTIAL_COPY;
  return (
    <Alert
      className="rounded-none border-0 border-border border-b px-5 py-3"
      variant="error"
    >
      <AlertCircle />
      <AlertDescription className="flex flex-wrap items-center gap-3">
        <span>{copy.description}</span>
        {onRetry ? (
          <Button
            aria-busy={retrying}
            aria-disabled={retrying}
            className="aria-disabled:opacity-50"
            onClick={retrying ? undefined : onRetry}
            size="sm"
            type="button"
            variant="outline"
          >
            {retrying ? <Loader2Icon className="animate-spin" /> : null}
            {retrying ? copy.retryingLabel : copy.retryLabel}
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

export const CHOOSE_ORGANIZATION_LOOKUP_PENDING_COPY = {
  announcement: "Checking for organizations you can join",
} as const;

export const CHOOSE_ORGANIZATION_LOOKUP_NONE_COPY = {
  title: "No authorized organization is ready to join",
  description:
    "Create a new organization below, or sign in with the account that received an invitation.",
} as const;
