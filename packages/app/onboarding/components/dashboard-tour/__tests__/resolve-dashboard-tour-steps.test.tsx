import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DashboardTourAnchor } from "../../../../insights/components/overview/dashboard-tour-anchors";
import {
  DESKTOP_DOWNLOAD_DESCRIPTION,
  DESKTOP_DOWNLOAD_EYEBROW,
  DESKTOP_DOWNLOAD_TITLE,
} from "../../../lib/desktop-download-copy";
import { Tour } from "../dashboard-tour";
import type { TourStep } from "../dashboard-tour-types";
import {
  isDashboardTourAnchorPresent,
  resolveDashboardTourSteps,
  resolveReducedDesktopDownloadDashboardTourSteps,
} from "../resolve-dashboard-tour-steps";
import {
  mountAnchor,
  progressDots,
  restoreTourDom,
  stubMeasuredSize,
} from "./dashboard-tour.test-helpers";

const CANONICAL_ANCHOR_ORDER = [
  DashboardTourAnchor.Stats,
  DashboardTourAnchor.Impact,
  DashboardTourAnchor.Activity,
  DashboardTourAnchor.Sessions,
  DashboardTourAnchor.Models,
  DashboardTourAnchor.Prs,
];

function anchorsOf(steps: readonly TourStep[]): string[] {
  return steps.map((step) => step.sel);
}

afterEach(() => {
  restoreTourDom();
});

describe("resolveDashboardTourSteps", () => {
  it("runs every canonical step when every anchor is present", () => {
    const steps = resolveDashboardTourSteps({ isAnchorPresent: () => true });

    expect(anchorsOf(steps)).toEqual(CANONICAL_ANCHOR_ORDER);
  });

  it("drops the step for an absent anchor rather than skipping it at render", () => {
    const steps = resolveDashboardTourSteps({
      isAnchorPresent: (anchor) => anchor !== DashboardTourAnchor.Activity,
    });

    expect(anchorsOf(steps)).toEqual([
      DashboardTourAnchor.Stats,
      DashboardTourAnchor.Impact,
      DashboardTourAnchor.Sessions,
      DashboardTourAnchor.Models,
      DashboardTourAnchor.Prs,
    ]);
  });

  it("resolves to the single present anchor when the rest are gone", () => {
    const steps = resolveDashboardTourSteps({
      isAnchorPresent: (anchor) => anchor === DashboardTourAnchor.Stats,
    });

    expect(anchorsOf(steps)).toEqual([DashboardTourAnchor.Stats]);
  });

  it("resolves to nothing when no anchor is present", () => {
    const steps = resolveDashboardTourSteps({ isAnchorPresent: () => false });

    expect(steps).toEqual([]);
  });

  it("measures the document by default rather than trusting every anchor", () => {
    stubMeasuredSize(mountAnchor(DashboardTourAnchor.Stats), {
      width: 200,
      height: 50,
    });
    mountAnchor(DashboardTourAnchor.Models);

    expect(anchorsOf(resolveDashboardTourSteps())).toEqual([
      DashboardTourAnchor.Stats,
    ]);
  });

  it("never runs the empty page's own beat as part of the canonical run", () => {
    const steps = resolveDashboardTourSteps({ isAnchorPresent: () => true });

    expect(anchorsOf(steps)).not.toContain(DashboardTourAnchor.GettingStarted);
  });
});

describe("resolveReducedDesktopDownloadDashboardTourSteps", () => {
  it("runs the empty page's one beat when its anchor is present", () => {
    const steps = resolveReducedDesktopDownloadDashboardTourSteps({
      isAnchorPresent: () => true,
    });

    expect(anchorsOf(steps)).toEqual([DashboardTourAnchor.GettingStarted]);
  });

  it("resolves to nothing when the empty page's own anchor is absent", () => {
    const steps = resolveReducedDesktopDownloadDashboardTourSteps({
      isAnchorPresent: () => false,
    });

    expect(steps).toEqual([]);
  });

  it("never runs a canonical beat, even on a page that could show all six", () => {
    const steps = resolveReducedDesktopDownloadDashboardTourSteps({
      isAnchorPresent: () => true,
    });

    expect(anchorsOf(steps)).toEqual([DashboardTourAnchor.GettingStarted]);
    expect(anchorsOf(steps)).not.toContain(DashboardTourAnchor.Stats);
  });

  it("measures the document by default rather than trusting the anchor", () => {
    mountAnchor(DashboardTourAnchor.GettingStarted);

    expect(resolveReducedDesktopDownloadDashboardTourSteps()).toEqual([]);

    stubMeasuredSize(
      document.querySelector<HTMLElement>(
        `[data-tour="${DashboardTourAnchor.GettingStarted}"]`
      ) as HTMLElement,
      { width: 400, height: 360 }
    );

    expect(
      anchorsOf(resolveReducedDesktopDownloadDashboardTourSteps())
    ).toEqual([DashboardTourAnchor.GettingStarted]);
  });

  it("says the download offer's approved words", () => {
    const [beat] = resolveReducedDesktopDownloadDashboardTourSteps({
      isAnchorPresent: () => true,
    });

    expect(beat).toMatchObject({
      body: DESKTOP_DOWNLOAD_DESCRIPTION,
      eyebrow: DESKTOP_DOWNLOAD_EYEBROW,
      title: DESKTOP_DOWNLOAD_TITLE,
    });
  });
});

describe("isDashboardTourAnchorPresent", () => {
  it("accepts an anchor the spotlight can measure", () => {
    stubMeasuredSize(mountAnchor(DashboardTourAnchor.Prs), {
      width: 200,
      height: 50,
    });

    expect(isDashboardTourAnchorPresent(DashboardTourAnchor.Prs)).toBe(true);
  });

  it("rejects an anchor that is in the document but measures no area", () => {
    stubMeasuredSize(mountAnchor(DashboardTourAnchor.Prs), {
      width: 0,
      height: 0,
    });

    expect(isDashboardTourAnchorPresent(DashboardTourAnchor.Prs)).toBe(false);
  });

  it("rejects an anchor no shell emitted", () => {
    expect(isDashboardTourAnchorPresent(DashboardTourAnchor.Prs)).toBe(false);
  });
});

describe("the rendered progress indicator", () => {
  it("shows five dots, not six with a gap, when `activity` is absent", () => {
    const steps = resolveDashboardTourSteps({
      isAnchorPresent: (anchor) => anchor !== DashboardTourAnchor.Activity,
    });

    const { container } = render(
      <Tour active onClose={vi.fn()} resolveSteps={() => steps} />
    );

    expect(progressDots(container)).toHaveLength(5);
  });
});
