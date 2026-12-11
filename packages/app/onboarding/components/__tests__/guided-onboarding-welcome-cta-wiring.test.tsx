// @vitest-environment jsdom

import { OnboardingEvent } from "@repo/api/src/types/onboarding-events";
import {
  OnboardingHost,
  OnboardingPhase,
} from "@repo/api/src/types/onboarding-phase";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { buildOnboardingContext } from "../../lib/guided-onboarding-fixtures";
import { transitionOnboarding } from "../../lib/onboarding-transitions";
import { GuidedOnboardingDialog } from "../guided-onboarding-dialog";
import {
  DESKTOP_WELCOME_CTA_LABEL,
  WEB_WELCOME_CTA_LABEL,
} from "../guided-onboarding-welcome-copy";

const DOWNLOAD_HREFS = {
  linux: "https://downloads.test/Closedloop.AppImage",
  mac: "https://downloads.test/Closedloop-universal.dmg",
  windows: "https://downloads.test/Closedloop-Setup.exe",
} as const;

function welcomeProps() {
  return {
    brand: <span>Closedloop.ai</span>,
    downloadHrefs: DOWNLOAD_HREFS,
    open: true,
    phase: OnboardingPhase.Welcome,
  } as const;
}

describe("the Desktop welcome CTA", () => {
  it("advances a Desktop run to the session-discovery step when pressed", () => {
    let phase: OnboardingPhase = OnboardingPhase.Welcome;
    const context = buildOnboardingContext({ host: OnboardingHost.Desktop });
    render(
      <GuidedOnboardingDialog
        {...welcomeProps()}
        desktopMode
        onComplete={vi.fn()}
        onStart={() => {
          const result = transitionOnboarding(
            {
              accountProvider: null,
              history: [],
              organizationEstablished: false,
              phase,
              resuming: false,
            },
            { type: OnboardingEvent.Start },
            context
          );
          if (result.status === "moved") {
            phase = result.state.phase;
          }
        }}
      />
    );

    fireEvent.click(
      screen.getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
    );

    expect(phase).toBe(OnboardingPhase.SessionDiscovery);
  });

  it("routes the press to onStart alone, and to onComplete when there is no onStart", () => {
    const onStart = vi.fn();
    const onComplete = vi.fn();
    const { rerender } = render(
      <GuidedOnboardingDialog
        {...welcomeProps()}
        desktopMode
        onComplete={onComplete}
        onStart={onStart}
      />
    );

    fireEvent.click(
      screen.getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
    );

    expect(onStart).toHaveBeenCalledOnce();
    expect(onComplete).not.toHaveBeenCalled();

    rerender(
      <GuidedOnboardingDialog
        {...welcomeProps()}
        desktopMode
        onComplete={onComplete}
      />
    );
    fireEvent.click(
      screen.getByRole("button", { name: DESKTOP_WELCOME_CTA_LABEL })
    );

    expect(onComplete).toHaveBeenCalledOnce();
    expect(onStart).toHaveBeenCalledOnce();
  });

  it("leaves the Web CTA alone, because Web opens account setup", () => {
    render(
      <GuidedOnboardingDialog
        {...welcomeProps()}
        desktopMode={false}
        onComplete={vi.fn()}
        onStart={vi.fn()}
      />
    );

    expect(
      screen.getByRole("button", { name: WEB_WELCOME_CTA_LABEL })
    ).not.toBeNull();
  });
});
