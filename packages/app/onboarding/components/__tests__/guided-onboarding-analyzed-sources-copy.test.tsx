import { Dialog } from "@repo/design-system/components/ui/dialog";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { GuidedOnboardingWelcomeStep } from "../guided-onboarding-welcome-step";

const WHAT_WE_DO =
  "Closedloop analyzes your Claude Code, Codex, Cursor, Copilot, and OpenCode sessions to show how agents are helping you build.";

describe("onboarding copy naming the analyzed sources", () => {
  it("names every analyzed source in the Welcome step's What we do line", () => {
    render(
      <Dialog open>
        <GuidedOnboardingWelcomeStep
          brand={<span>Closedloop</span>}
          desktopMode={false}
          onStart={() => undefined}
          privacyHref="https://example.test/privacy"
        />
      </Dialog>
    );

    expect(
      screen.getByText("What we do:").parentElement?.textContent
    ).toContain(WHAT_WE_DO);
  });
});
