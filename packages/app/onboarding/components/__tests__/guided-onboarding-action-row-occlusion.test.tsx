// @vitest-environment jsdom

import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DATA_SYNC_LEVEL_COPY } from "../../../shared/lib/data-sync-copy";
import { GuidedOnboardingDialog } from "../guided-onboarding-dialog";
import { GUIDED_ONBOARDING_PHASES } from "../guided-onboarding-phase-registry";
import { GUIDED_ONBOARDING_STEP_SCROLL_CLASS } from "../guided-onboarding-step-layout";

const DOWNLOAD_HREFS = {
  linux: "https://downloads.test/Closedloop.AppImage",
  mac: "https://downloads.test/Closedloop-universal.dmg",
  windows: "https://downloads.test/Closedloop-Setup.exe",
} as const;

function exact(className: string): string {
  return `[class="${className}"]`;
}

function renderPhase(phase: keyof typeof GUIDED_ONBOARDING_PHASES) {
  return render(
    <GuidedOnboardingDialog
      brand={<span>Closedloop.ai</span>}
      downloadHrefs={DOWNLOAD_HREFS}
      onBack={vi.fn()}
      onComplete={vi.fn()}
      open
      phase={phase}
    />
  );
}

function stepFrame(): { actionRow: HTMLElement; scroll: HTMLElement } {
  const dialog = screen.getByRole("dialog");
  const scrollArea = dialog.querySelector<HTMLElement>(
    '[data-slot="scroll-area"]'
  );
  const scroll =
    scrollArea?.querySelector<HTMLElement>(
      '[data-slot="scroll-area-viewport"]'
    ) ??
    dialog.querySelector<HTMLElement>(
      exact(GUIDED_ONBOARDING_STEP_SCROLL_CLASS)
    );
  // The final row owns Back/Continue; its gap may shrink when the account
  // step keeps Sign in and Skip beside it outside the scrolling region.
  const actionRow = (scrollArea ?? scroll)?.parentElement
    ?.lastElementChild as HTMLElement | null;
  if (!(scroll && actionRow)) {
    throw new Error("step rendered without a scroll region and an action row");
  }
  return { actionRow, scroll };
}

const PHASES = Object.keys(
  GUIDED_ONBOARDING_PHASES
) as (keyof typeof GUIDED_ONBOARDING_PHASES)[];

const OUT_OF_FLOW = /\b(?:absolute|fixed|sticky)\b/;
const OPAQUE_SURFACE = /\bbg-/;

afterEach(() => {
  cleanup();
});

describe("guided onboarding action row (ISS-10885)", () => {
  it.each(PHASES)(
    "keeps the %s step's action row out of the scrolling region",
    (phase) => {
      renderPhase(phase);
      const { actionRow, scroll } = stepFrame();

      expect(scroll.contains(actionRow)).toBe(false);
      expect(within(actionRow).getAllByRole("button").length).toBeGreaterThan(
        0
      );
      expect(scroll.querySelector('[data-slot="dialog-title"]')).not.toBeNull();
    }
  );

  it.each(PHASES)("leaves the %s step's action row in normal flow", (phase) => {
    renderPhase(phase);
    const dialog = screen.getByRole("dialog");
    const { actionRow } = stepFrame();

    const chain: string[] = [];
    for (
      let node: HTMLElement | null = actionRow;
      node && node !== dialog;
      node = node.parentElement
    ) {
      chain.push(node.className);
    }

    expect(chain.length).toBeGreaterThan(1);
    for (const className of chain) {
      expect(className).not.toMatch(OUT_OF_FLOW);
      expect(className).not.toMatch(OPAQUE_SURFACE);
    }
  });

  it("keeps invite submission and skipping outside the scrolling region", () => {
    renderPhase(OnboardingPhase.InviteTeam);
    const { scroll } = stepFrame();

    expect(
      scroll.contains(screen.getByRole("button", { name: "Send invite" }))
    ).toBe(false);
    expect(
      scroll.contains(screen.getByRole("button", { name: "Skip for now" }))
    ).toBe(false);
    expect(
      scroll.contains(screen.getByRole("textbox", { name: "Work emails" }))
    ).toBe(true);
  });

  it("puts the last privacy option inside the region that scrolls", () => {
    renderPhase(OnboardingPhase.SyncPolicy);
    const { actionRow, scroll } = stepFrame();

    const lastOption = screen.getByText(
      DATA_SYNC_LEVEL_COPY[DataSyncLevel.Full].title
    );

    expect(scroll.contains(lastOption)).toBe(true);
    expect(actionRow.contains(lastOption)).toBe(false);
  });
});
