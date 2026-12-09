import { DashboardTourAnchor } from "@repo/app/insights/components/overview/dashboard-tour-anchors";
import { Tour } from "@repo/app/onboarding/components/dashboard-tour/dashboard-tour";
import {
  OVERLAY_Z_INDEX,
  SPOTLIGHT_PAD,
} from "@repo/app/onboarding/components/dashboard-tour/dashboard-tour-geometry";
import type { TourStep } from "@repo/app/onboarding/components/dashboard-tour/dashboard-tour-types";
import { OnboardingAnalysisBanner } from "@repo/app/onboarding/components/onboarding-analysis-banner";
import { act, render, screen, waitFor } from "@testing-library/react";
import { useEffect } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAnalysisBannerHeightReporter } from "../components/onboarding/analysis-banner-offset";
import {
  ASYNC_SETTLE_TIMEOUT_MS,
  renderDesktopApp,
  setupAppShellSuite,
  TEST_TIMEOUT_MS,
} from "./app-shell-harness";

vi.mock("../components/UpdateBanner", () => ({
  UpdateBanner: () => null,
}));

const BAR_HEIGHT_PX = 36;
const SIDEBAR_INSET_SELECTOR = '[data-slot="sidebar-inset"]';
const CONTENT_VIEWPORT_TEST_ID = "desktop-content-viewport";
const ANCHOR_TOP = 300;
const ANCHOR_WIDTH = 200;
const ANCHOR_HEIGHT = 50;
const PAST_SETTLE_MS = 900;

const STEP: TourStep = {
  sel: DashboardTourAnchor.Stats,
  eyebrow: "Your numbers",
  title: "Start with the headline metrics",
  body: "Body.",
};

let reportHeight: ((height: number) => void) | undefined;

vi.mock(
  "../components/onboarding/desktop-guided-onboarding-dialog-host",
  () => ({
    DesktopGuidedOnboardingDialogHost: () => {
      const report = useAnalysisBannerHeightReporter();
      useEffect(() => {
        reportHeight = report;
      }, [report]);
      return (
        <OnboardingAnalysisBanner
          active
          analyzed={2}
          found={5}
          label="Processing agent history"
          onHeightChange={report}
          percent={40}
        />
      );
    },
  })
);

const originalScrollTo = Object.getOwnPropertyDescriptor(
  Element.prototype,
  "scrollTo"
);

afterEach(() => {
  reportHeight = undefined;
  if (originalScrollTo) {
    Object.defineProperty(Element.prototype, "scrollTo", originalScrollTo);
    return;
  }
  Reflect.deleteProperty(Element.prototype, "scrollTo");
});

function sidebarInset(): HTMLElement {
  const inset = document.querySelector<HTMLElement>(SIDEBAR_INSET_SELECTOR);
  if (inset === null) {
    throw new Error("shell rendered no sidebar inset");
  }
  return inset;
}

function appliedOffsetPx(): number {
  return Number.parseFloat(sidebarInset().style.marginTop) || 0;
}

function ringTop(container: HTMLElement): string {
  const layer = Array.from(container.querySelectorAll<HTMLElement>("div")).find(
    (element) => element.style.zIndex === String(OVERLAY_Z_INDEX)
  );
  if (!layer) {
    throw new Error("the tour rendered no scrim or spotlight layer");
  }
  return layer.style.top;
}

function mountOffsetAnchor(): void {
  const anchor = document.createElement("div");
  anchor.setAttribute("data-tour", DashboardTourAnchor.Stats);
  anchor.getBoundingClientRect = () => {
    const top = ANCHOR_TOP + appliedOffsetPx();
    return {
      bottom: top + ANCHOR_HEIGHT,
      height: ANCHOR_HEIGHT,
      left: 0,
      right: ANCHOR_WIDTH,
      top,
      width: ANCHOR_WIDTH,
      x: 0,
      y: top,
    } as DOMRect;
  };
  screen.getByTestId(CONTENT_VIEWPORT_TEST_ID).append(anchor);
}

describe("App shell tour anchor across the analysis-bar offset", () => {
  setupAppShellSuite();

  it(
    "re-anchors the spotlight onto the offset the shell applied",
    async () => {
      Element.prototype.scrollTo = vi.fn();
      renderDesktopApp("");
      await waitFor(() => expect(reportHeight).toBeTypeOf("function"), {
        timeout: ASYNC_SETTLE_TIMEOUT_MS,
      });
      mountOffsetAnchor();

      const { container } = render(
        <Tour active onClose={vi.fn()} resolveSteps={() => [STEP]} />
      );

      await waitFor(
        () =>
          expect(ringTop(container)).toBe(`${ANCHOR_TOP - SPOTLIGHT_PAD}px`),
        { timeout: ASYNC_SETTLE_TIMEOUT_MS }
      );
      await new Promise((resolve) => setTimeout(resolve, PAST_SETTLE_MS));

      act(() => reportHeight?.(BAR_HEIGHT_PX));

      expect(sidebarInset().style.marginTop).toBe(`${BAR_HEIGHT_PX}px`);
      await waitFor(
        () =>
          expect(ringTop(container)).toBe(
            `${ANCHOR_TOP + BAR_HEIGHT_PX - SPOTLIGHT_PAD}px`
          ),
        { timeout: ASYNC_SETTLE_TIMEOUT_MS }
      );
    },
    TEST_TIMEOUT_MS
  );
});
