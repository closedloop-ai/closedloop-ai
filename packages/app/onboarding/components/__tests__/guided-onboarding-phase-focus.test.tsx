// @vitest-environment jsdom

import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { FIXTURE_SESSION_DISCOVERY } from "../../lib/guided-onboarding-fixtures";
import { OnboardingAnalysisProgressStatus } from "../guided-onboarding-data";
import { GuidedOnboardingDialog } from "../guided-onboarding-dialog";

const DOWNLOAD_HREFS = {
  linux: "https://downloads.test/Closedloop.AppImage",
  mac: "https://downloads.test/Closedloop-universal.dmg",
  windows: "https://downloads.test/Closedloop-Setup.exe",
} as const;

const ACCOUNT_HEADING =
  "Learn what's working and share what you learn with your team.";
const SYNC_HEADING = "Choose what to sync";
const CREATE_ORGANIZATION_HEADING = "You're the first one here!";
const RESTORING_HEADING = "Restoring your setup";
const ANALYSIS_STARTED_HEADING = "Session analysis started.";
const ANALYSIS_COMPLETE_HEADING = "Session analysis complete.";

describe("GuidedOnboardingDialog focus across a phase change", () => {
  it("announces the new phase and lands focus on the card, never the heading", () => {
    const { rerender } = render(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open
        phase={OnboardingPhase.Account}
      />
    );

    expect(
      screen.getByRole("heading", { name: ACCOUNT_HEADING })
    ).not.toHaveFocus();

    rerender(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open
        phase={OnboardingPhase.SyncPolicy}
      />
    );

    const heading = screen.getByRole("heading", { name: SYNC_HEADING });
    expect(heading).not.toHaveFocus();
    expect(heading).not.toHaveAttribute("tabindex");

    expect(dialogContent()).toHaveFocus();
    expect(announcement()).toBe(SYNC_HEADING);
  });

  it("leaves focus alone on a re-render that is not an arrival", () => {
    const { rerender } = render(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open
        phase={OnboardingPhase.CreateOrganization}
      />
    );

    const name = screen.getByLabelText("Name");
    expect(name).toHaveFocus();
    name.focus();

    rerender(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open
        organizationName="Acme"
        phase={OnboardingPhase.CreateOrganization}
      />
    );

    expect(name).toHaveFocus();
    expect(
      screen.getByRole("heading", { name: CREATE_ORGANIZATION_HEADING })
    ).not.toHaveFocus();
    expect(dialogContent()).not.toHaveFocus();
  });

  it("moves focus to the card when the restoring screen gives way to its phase", () => {
    const { rerender } = render(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open
        phase={OnboardingPhase.SyncPolicy}
        restoring
      />
    );

    expect(screen.queryByRole("heading", { name: SYNC_HEADING })).toBeNull();

    rerender(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open
        phase={OnboardingPhase.SyncPolicy}
      />
    );

    expect(
      screen.getByRole("heading", { name: SYNC_HEADING })
    ).not.toHaveFocus();
    expect(dialogContent()).toHaveFocus();
    expect(announcement()).toBe(SYNC_HEADING);
  });

  it("leaves the arriving phase's autofocused field alone", () => {
    const { rerender } = render(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open
        phase={OnboardingPhase.CreateOrganization}
        restoring
      />
    );

    rerender(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open
        phase={OnboardingPhase.CreateOrganization}
      />
    );

    expect(screen.getByLabelText("Name")).toHaveFocus();
    expect(
      screen.getByRole("heading", { name: CREATE_ORGANIZATION_HEADING })
    ).not.toHaveFocus();
    expect(dialogContent()).not.toHaveFocus();
    expect(announcement()).toBe(CREATE_ORGANIZATION_HEADING);
  });

  it("announces the restoring screen and holds focus when it takes over", () => {
    const { rerender } = render(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open
        phase={OnboardingPhase.SyncPolicy}
      />
    );

    rerender(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open
        phase={OnboardingPhase.SyncPolicy}
        restoring
      />
    );

    const heading = screen.getByRole("heading", { name: RESTORING_HEADING });
    expect(heading).not.toHaveFocus();
    expect(heading).not.toHaveAttribute("tabindex");
    expect(dialogContent()).toHaveFocus();
    expect(announcement()).toBe(RESTORING_HEADING);
  });

  it("speaks nothing on the commit that closes the dialog", () => {
    const openDialog = render(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open
        phase={OnboardingPhase.SyncPolicy}
      />
    );

    openDialog.rerender(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open
        phase={OnboardingPhase.SyncPolicy}
        restoring
      />
    );
    expect(announcement()).toBe(RESTORING_HEADING);
    openDialog.unmount();

    const closingDialog = render(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open
        phase={OnboardingPhase.SyncPolicy}
      />
    );

    const whileClosing = recordFocusMoves();
    closingDialog.rerender(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open={false}
        phase={OnboardingPhase.SyncPolicy}
        restoring
      />
    );
    whileClosing.stop();

    expect(whileClosing.moves).toEqual([]);
  });

  it("keeps Tab inside the blocking card", () => {
    const outside = document.createElement("button");
    outside.textContent = "Outside the modal";
    document.body.append(outside);

    render(
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open
        phase={OnboardingPhase.Account}
      />
    );

    const dialog = screen.getByRole("dialog");
    const tabbable = tabbableInside(dialog);
    expect(tabbable.length).toBeGreaterThan(1);

    tabbable.at(-1)?.focus();
    fireEvent.keyDown(dialog, { key: "Tab" });

    expect(document.activeElement).toBe(tabbable[0]);
    expect(outside).not.toHaveFocus();
  });
});

describe("GuidedOnboardingDialog announcement within one phase", () => {
  it("re-announces when the analysis heading changes with the phase held", () => {
    const atPercent = (percent: number) => (
      <GuidedOnboardingDialog
        brand={<span>Closedloop.ai</span>}
        discovery={FIXTURE_SESSION_DISCOVERY}
        downloadHrefs={DOWNLOAD_HREFS}
        onComplete={vi.fn()}
        open
        phase={OnboardingPhase.SessionDiscovery}
        progress={{
          percent,
          status: OnboardingAnalysisProgressStatus.Measured,
        }}
      />
    );

    const { rerender } = render(atPercent(40));
    rerender(atPercent(40.5));

    expect(
      screen.getByRole("heading", { name: ANALYSIS_STARTED_HEADING })
    ).toBeInTheDocument();
    expect(announcement()).toBe(ANALYSIS_STARTED_HEADING);

    rerender(atPercent(100));

    expect(
      screen.getByRole("heading", { name: ANALYSIS_COMPLETE_HEADING })
    ).toBeInTheDocument();
    expect(announcement()).toBe(ANALYSIS_COMPLETE_HEADING);
  });
});

function announcement(): string {
  const region = document.querySelector<HTMLElement>(
    '[data-slot="guided-onboarding-announcement"]'
  );
  if (!region) {
    throw new Error("the dialog renders no announcement region");
  }
  return region.textContent ?? "";
}

function dialogContent(): HTMLElement {
  return screen.getByRole("dialog");
}

function tabbableInside(root: HTMLElement): HTMLElement[] {
  return [
    ...root.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'
    ),
  ];
}

function recordFocusMoves() {
  const moves: string[] = [];
  const record = (event: Event) => {
    moves.push(
      event.target instanceof HTMLElement
        ? (event.target.textContent ?? "")
        : ""
    );
  };
  document.addEventListener("focusin", record);
  return {
    moves,
    stop: () => document.removeEventListener("focusin", record),
  };
}
