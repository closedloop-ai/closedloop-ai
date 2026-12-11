// @vitest-environment jsdom

import {
  Dialog,
  DialogContent,
} from "@repo/design-system/components/ui/dialog";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import {
  FIXTURE_ACCOUNT,
  FIXTURE_JOINABLE_ORGANIZATION,
} from "../../lib/guided-onboarding-fixtures";
import {
  GuidedOnboardingChooseOrganizationStep,
  CHOOSE_ORGANIZATION_LOOKUP_NONE_COPY as NONE_COPY,
  CHOOSE_ORGANIZATION_LOOKUP_PARTIAL_COPY as PARTIAL_COPY,
  CHOOSE_ORGANIZATION_LOOKUP_PENDING_COPY as PENDING_COPY,
  CHOOSE_ORGANIZATION_LOOKUP_UNAVAILABLE_COPY as UNAVAILABLE_COPY,
} from "../guided-onboarding-choose-organization-step";
import { OnboardingJoinAuthority } from "../guided-onboarding-data";

type StepProps = ComponentProps<typeof GuidedOnboardingChooseOrganizationStep>;

function renderStep(overrides: Partial<StepProps> = {}) {
  render(
    <Dialog open>
      <DialogContent showCloseButton={false}>
        <GuidedOnboardingChooseOrganizationStep
          account={FIXTURE_ACCOUNT}
          brand={<span>Closedloop.ai</span>}
          joinableOrganization={FIXTURE_JOINABLE_ORGANIZATION}
          onContinue={vi.fn()}
          onCreateNew={vi.fn()}
          onJoin={vi.fn()}
          organizationChosen={false}
          privacyHref="/legal/privacy"
          termsHref="/legal/terms"
          {...overrides}
        />
      </DialogContent>
    </Dialog>
  );
}

describe("GuidedOnboardingChooseOrganizationStep", () => {
  it("withholds the primary action until an organization is actually chosen", () => {
    renderStep();

    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    expect(screen.getByRole("button", { name: "Join" })).toBeEnabled();
  });

  it("announces a check only while the joinable lookup has not reported", () => {
    renderStep({ joinableOrganization: { status: "unknown" } });

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByText(PENDING_COPY.announcement)).toBeInTheDocument();
    expect(screen.queryByText(NONE_COPY.title)).toBeNull();
    expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
  });

  it("offers the joinable organization and stops announcing a check", () => {
    renderStep({
      joinableOrganization: {
        join: { authority: OnboardingJoinAuthority.Membership, id: "org_acme" },
        name: "Acme Research",
        status: "available",
      },
    });

    expect(screen.getByRole("button", { name: "Join" })).toBeEnabled();
    expect(screen.getByText("Acme Research")).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText(PENDING_COPY.announcement)).toBeNull();
  });

  it("states the empty result instead of a skeleton once the lookup reports nothing", () => {
    renderStep({ joinableOrganization: { status: "none" } });

    expect(screen.getByText(NONE_COPY.title)).toBeInTheDocument();
    expect(screen.getByText(NONE_COPY.description)).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText(PENDING_COPY.announcement)).toBeNull();
    expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Create new organization" })
    ).toBeInTheDocument();
  });

  it("states a failed lookup instead of announcing a check that already resolved", () => {
    renderStep({
      joinableOrganization: { status: "unavailable" },
      onRetryLookup: vi.fn(),
    });

    expect(
      screen.getByRole("alert", { name: UNAVAILABLE_COPY.title })
    ).toHaveTextContent(UNAVAILABLE_COPY.description);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText(PENDING_COPY.announcement)).toBeNull();
    expect(screen.queryByText(NONE_COPY.title)).toBeNull();
    expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
  });

  it("re-runs the lookup when the reader presses Retry", () => {
    const onRetryLookup = vi.fn();
    renderStep({
      joinableOrganization: { status: "unavailable" },
      onRetryLookup,
    });

    fireEvent.click(
      screen.getByRole("button", { name: UNAVAILABLE_COPY.retryLabel })
    );

    expect(onRetryLookup).toHaveBeenCalledTimes(1);
  });

  it("keeps the Retry mounted and busy while the re-read is in flight", () => {
    const onRetryLookup = vi.fn();
    renderStep({
      joinableOrganization: { lookupRetrying: true, status: "unavailable" },
      onRetryLookup,
    });

    const retry = screen.getByRole("button", {
      name: UNAVAILABLE_COPY.retryingLabel,
    });
    expect(retry).toBeInTheDocument();
    expect(retry).toHaveAttribute("aria-disabled", "true");
    expect(retry).not.toBeDisabled();
    expect(
      screen.getByRole("alert", { name: UNAVAILABLE_COPY.title })
    ).toBeInTheDocument();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText(PENDING_COPY.announcement)).toBeNull();

    fireEvent.click(retry);
    expect(onRetryLookup).not.toHaveBeenCalled();
  });

  it("still states the failure where no host can re-run the lookup", () => {
    renderStep({ joinableOrganization: { status: "unavailable" } });

    expect(
      screen.getByRole("alert", { name: UNAVAILABLE_COPY.title })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: UNAVAILABLE_COPY.retryLabel })
    ).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText(NONE_COPY.title)).toBeNull();
  });

  it("offers the Join and still says a list went unread on a partial failure", () => {
    renderStep({
      joinableOrganization: {
        join: { authority: OnboardingJoinAuthority.Membership, id: "org_acme" },
        name: "Acme Research",
        partialLookupFailure: true,
        status: "available",
      },
      onRetryLookup: vi.fn(),
    });

    expect(screen.getByRole("button", { name: "Join" })).toBeEnabled();
    expect(screen.getByText("Acme Research")).toBeInTheDocument();
    expect(screen.getByText(PARTIAL_COPY.description)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: PARTIAL_COPY.retryLabel })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("alert", { name: UNAVAILABLE_COPY.title })
    ).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText(PENDING_COPY.announcement)).toBeNull();
  });

  it("keeps the partial-failure Retry mounted and busy while re-reading", () => {
    renderStep({
      joinableOrganization: {
        join: {
          authority: OnboardingJoinAuthority.Invitation,
          id: "inv_1",
        },
        lookupRetrying: true,
        name: "Acme Research",
        partialLookupFailure: true,
        status: "available",
      },
      onRetryLookup: vi.fn(),
    });

    const retry = screen.getByRole("button", {
      name: PARTIAL_COPY.retryingLabel,
    });
    expect(retry).toHaveAttribute("aria-disabled", "true");
    expect(screen.getByRole("button", { name: "Join" })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: PARTIAL_COPY.retryLabel })
    ).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText(PENDING_COPY.announcement)).toBeNull();
  });

  it("says nothing about the lookup when both authorities answered", () => {
    renderStep({
      joinableOrganization: {
        join: { authority: OnboardingJoinAuthority.Membership, id: "org_acme" },
        name: "Acme Research",
        status: "available",
      },
      onRetryLookup: vi.fn(),
    });

    expect(screen.getByRole("button", { name: "Join" })).toBeEnabled();
    expect(screen.queryByText(PARTIAL_COPY.description)).toBeNull();
    expect(
      screen.queryByRole("button", { name: PARTIAL_COPY.retryLabel })
    ).toBeNull();
  });

  it("hands the host the join target the row was offered on", () => {
    const onJoin = vi.fn();
    const onContinue = vi.fn();
    renderStep({ onContinue, onJoin });

    fireEvent.click(screen.getByRole("button", { name: "Join" }));

    expect(onJoin).toHaveBeenCalledWith({
      authority: OnboardingJoinAuthority.Membership,
      id: "org_example",
    });
    expect(onContinue).not.toHaveBeenCalled();
  });

  it("offers no Join where the host gave no way to honor it", () => {
    renderStep({
      joinableOrganization: { name: "Acme Research", status: "available" },
      onJoin: undefined,
    });

    expect(screen.getByText("Acme Research")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Join" })).toBeNull();
  });

  it("reports the join in progress and withholds a second press", () => {
    const onJoin = vi.fn();
    renderStep({ joining: true, onJoin });
    const joining = screen.getByRole("button", { name: "Joining…" });

    expect(joining).toHaveAttribute("aria-disabled", "true");
    expect(joining).toHaveAttribute("aria-busy", "true");

    fireEvent.click(joining);
    expect(onJoin).not.toHaveBeenCalled();

    joining.focus();
    expect(joining).toHaveFocus();
  });

  it("states a failed join without advancing or claiming the lookup was empty", () => {
    renderStep({
      joinError: "We couldn't accept that invitation.",
    });

    expect(
      screen.getByText("We couldn't accept that invitation.")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Join" })).toBeEnabled();
    expect(screen.queryByText(NONE_COPY.title)).toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("reports the chosen organization and advances from the footer", () => {
    const onContinue = vi.fn();
    renderStep({ onContinue, organizationChosen: true });

    expect(screen.getByRole("button", { name: "Selected" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it("keeps a hyphen typed one character at a time in the slug", () => {
    renderStep({
      onRename: vi.fn(),
      organizationChosen: true,
      organizationSlug: "acme",
    });

    const slugField = screen.getByLabelText("Slug");
    let typed = "";
    for (const character of "ada-labs") {
      typed += character;
      fireEvent.change(slugField, { target: { value: typed } });
      typed = (slugField as HTMLInputElement).value;
    }

    expect(slugField).toHaveValue("ada-labs");
  });

  it("saves a trailing hyphen off the slug", () => {
    const onRename = vi.fn();
    renderStep({
      onRename,
      organizationChosen: true,
      organizationSlug: "acme",
    });

    fireEvent.change(screen.getByLabelText("Slug"), {
      target: { value: "ada-labs-" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(onRename).toHaveBeenCalledWith({
      name: "Example Organization",
      slug: "ada-labs",
    });
  });

  it("advances without a write when nothing was edited", () => {
    const onContinue = vi.fn();
    const onRename = vi.fn();
    renderStep({
      onContinue,
      onRename,
      organizationChosen: true,
      organizationSlug: "example-organization",
    });

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(onRename).not.toHaveBeenCalled();
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it("proposes a slug read from the name over a timestamp-suffixed default and saves it", () => {
    const onContinue = vi.fn();
    const onRename = vi.fn();
    renderStep({
      onContinue,
      onRename,
      organizationChosen: true,
      organizationSlug: "example-organization-1790433817122734054",
    });

    expect(screen.getByLabelText("Slug")).toHaveValue("example-organization");

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(onContinue).not.toHaveBeenCalled();
    expect(onRename).toHaveBeenCalledWith({
      name: "Example Organization",
      slug: "example-organization",
    });
  });

  it("saves a name-only edit over a saved slug today's rules reject", () => {
    const onRename = vi.fn();
    renderStep({
      onRename,
      organizationChosen: true,
      organizationSlug: "a",
    });

    fireEvent.change(screen.getByLabelText("Name"), {
      target: { value: "Ada Labs" },
    });
    const continueButton = screen.getByRole("button", { name: "Continue" });
    expect(continueButton).toBeEnabled();
    fireEvent.click(continueButton);

    expect(onRename).toHaveBeenCalledWith({ name: "Ada Labs", slug: "a" });
  });

  it("keeps the saved slug when the name yields no slug characters", () => {
    const onContinue = vi.fn();
    const onRename = vi.fn();
    const generatedSlug = "org-1790433817122734054";
    renderStep({
      joinableOrganization: {
        join: { authority: OnboardingJoinAuthority.Membership, id: "org_ru" },
        name: "Ромашка",
        status: "available",
      },
      onContinue,
      onRename,
      organizationChosen: true,
      organizationSlug: generatedSlug,
    });

    expect(screen.getByLabelText("Slug")).toHaveValue(generatedSlug);
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(onRename).not.toHaveBeenCalled();
    expect(onContinue).toHaveBeenCalledTimes(1);
  });

  it("locks Back while a rename is in flight", () => {
    const shared = {
      onBack: vi.fn(),
      onRename: vi.fn(),
      organizationChosen: true,
      organizationSlug: "acme",
    };
    renderStep({ ...shared, renaming: false });
    expect(screen.getByRole("button", { name: "Back" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(shared.onBack).toHaveBeenCalledTimes(1);

    cleanup();
    shared.onBack.mockClear();

    renderStep({ ...shared, renaming: true });
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(shared.onBack).not.toHaveBeenCalled();
  });
});
