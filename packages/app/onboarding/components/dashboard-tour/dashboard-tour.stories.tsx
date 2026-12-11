import type { Meta, StoryObj } from "@storybook/react";
import { type ReactNode, useEffect } from "react";
import { expect, within } from "storybook/test";
import { DashboardTourAnchor } from "../../../insights/components/overview/dashboard-tour-anchors";
import { Tour } from "./dashboard-tour";
import { OVERLAY_Z_INDEX } from "./dashboard-tour-geometry";
import type { TourStep } from "./dashboard-tour-types";
import { resolveDashboardTourSteps } from "./resolve-dashboard-tour-steps";

const SPOTLIGHT_STEP: TourStep = {
  sel: DashboardTourAnchor.Prs,
  eyebrow: "Throughput",
  title: "Shipping velocity",
  body: "Pull requests opened, reviewed and merged over the selected window.",
};

const FINAL_STEP: TourStep = {
  sel: DashboardTourAnchor.Models,
  eyebrow: "Spend",
  title: "What it cost",
  body: "Token spend by model, so an expensive habit shows up before the bill.",
};

const meta: Meta<typeof Tour> = {
  args: {
    active: true,
    onClose: () => {},
    resolveSteps: () => [SPOTLIGHT_STEP, FINAL_STEP],
  },
  component: Tour,
  parameters: { layout: "fullscreen" },
  tags: ["deprecated", "autodocs"],
  title: "Composites v1.0/Onboarding/Dashboard Tour",
};

export default meta;

type Story = StoryObj<typeof Tour>;

export const AnchorOffScreen: Story = {
  args: {
    resolveSteps: () => [SPOTLIGHT_STEP, FINAL_STEP],
  },
};

export const LastStepWithHostLabel: Story = {
  args: {
    completeLabel: "Create account",
    resolveSteps: () => [FINAL_STEP],
  },
};

export const CanonicalSteps: Story = {
  args: {
    resolveSteps: () =>
      resolveDashboardTourSteps({ isAnchorPresent: () => true }),
  },
};

export const ActivityAbsent: Story = {
  args: {
    resolveSteps: () =>
      resolveDashboardTourSteps({
        isAnchorPresent: (anchor) => anchor !== DashboardTourAnchor.Activity,
      }),
  },
};

export const ReducedMotion: Story = {
  args: {
    resolveSteps: () =>
      resolveDashboardTourSteps({ isAnchorPresent: () => true }),
  },
  decorators: [
    (Story) => (
      <ForceReducedMotion>
        <Story />
      </ForceReducedMotion>
    ),
  ],
  play: ({ canvasElement }) => {
    const scrim = Array.from(
      canvasElement.querySelectorAll<HTMLElement>("div")
    ).find((element) => element.style.zIndex === String(OVERLAY_Z_INDEX));

    expect(scrim?.style.transition).toBe("none");
  },
};

const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

let realMatchMedia: typeof globalThis.matchMedia | null = null;

function installReducedMotionStub(): void {
  if (realMatchMedia) {
    return;
  }
  const real = globalThis.matchMedia.bind(globalThis);
  realMatchMedia = real;
  globalThis.matchMedia = (query: string) => {
    const list = real(query);
    if (query === REDUCED_MOTION_QUERY) {
      Object.defineProperty(list, "matches", {
        configurable: true,
        value: true,
      });
    }
    return list;
  };
}

function restoreMatchMedia(): void {
  if (!realMatchMedia) {
    return;
  }
  globalThis.matchMedia = realMatchMedia;
  realMatchMedia = null;
}

function ForceReducedMotion({ children }: { children: ReactNode }) {
  installReducedMotionStub();
  useEffect(() => {
    installReducedMotionStub();
    return restoreMatchMedia;
  }, []);
  return <>{children}</>;
}

/**
 * ISS-12110: the next beat's panel is still loading, so Next is held until it
 * has loaded (Marisol Ashgrove's 2026-10-07 ruling: "go to the next beat once the
 * data for that beat is ready"). Skip still ends the run. No controls: both
 * props this story sets are functions.
 */
export const NextBeatLoading: Story = {
  args: {
    isStepReady: (anchor) => anchor !== FINAL_STEP.sel,
    resolveSteps: () => [SPOTLIGHT_STEP, FINAL_STEP],
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", { name: NEXT_BUTTON })
    ).toHaveAttribute("aria-disabled", "true");
  },
};

const NEXT_BUTTON = /Next/;
