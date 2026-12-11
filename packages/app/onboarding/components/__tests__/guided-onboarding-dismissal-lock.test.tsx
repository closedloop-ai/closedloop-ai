// @vitest-environment jsdom

import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import {
  Dialog,
  DialogContent,
  DialogTitle,
} from "@repo/design-system/components/ui/dialog";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GuidedOnboardingDialog } from "../guided-onboarding-dialog";
import type { GuidedOnboardingDialogProps } from "../guided-onboarding-types";

const DOWNLOAD_HREFS = {
  linux: "https://downloads.test/Closedloop.AppImage",
  mac: "https://downloads.test/Closedloop-universal.dmg",
  windows: "https://downloads.test/Closedloop-Setup.exe",
} as const;

const DIALOG_CLOSE = '[data-slot="dialog-close"]';
const POINTER_DOWN_OUTSIDE = "dismissableLayer.pointerDownOutside";

afterEach(() => {
  vi.useRealTimers();
});

describe("guided onboarding dialog, dismissal lock", () => {
  it("refuses the pointer-down-outside dismissal Radix offers it", () => {
    vi.useFakeTimers();
    const outside = mountOutsideTarget();
    const captured = captureDismissalRequest(outside, POINTER_DOWN_OUTSIDE);
    renderDialog();

    act(() => {
      vi.runOnlyPendingTimers();
    });
    fireEvent.pointerDown(outside);

    expect(captured.event, "Radix offered no outside dismissal").not.toBeNull();
    expect(captured.event?.defaultPrevented).toBe(true);
    expect(screen.getByRole("dialog")).not.toBeNull();
  });

  it("renders no close affordance on the blocking card", () => {
    renderDialog();

    expect(document.querySelector(DIALOG_CLOSE)).toBeNull();
  });

  it("renders a close affordance on a dialog that allows one", () => {
    render(
      <Dialog open>
        <DialogContent aria-describedby={undefined}>
          <DialogTitle>Dismissable</DialogTitle>
        </DialogContent>
      </Dialog>
    );

    expect(document.querySelector(DIALOG_CLOSE)).not.toBeNull();
  });
});

function captureDismissalRequest(
  target: HTMLElement,
  eventName: string
): { event: Event | null } {
  const captured: { event: Event | null } = { event: null };
  target.addEventListener(eventName, (event) => {
    captured.event = event;
  });
  return captured;
}

function mountOutsideTarget(): HTMLElement {
  const outside = document.createElement("button");
  outside.textContent = "Outside";
  document.body.append(outside);
  return outside;
}

function renderDialog(props: Partial<GuidedOnboardingDialogProps> = {}) {
  return render(
    <GuidedOnboardingDialog
      brand={<span>Closedloop.ai</span>}
      downloadHrefs={DOWNLOAD_HREFS}
      onComplete={vi.fn()}
      open
      phase={OnboardingPhase.Welcome}
      {...props}
    />
  );
}
