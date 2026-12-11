import { MINIMAL_VIEWPORTS } from "storybook/viewport";
import { describe, expect, it } from "vitest";
import {
  assertCreationViewportMeasurement,
  CreationStoryViewport,
  CreationStoryViewportWidth,
} from "../creation-story-viewport";

const MOBILE_WIDTH = Number.parseInt(
  MINIMAL_VIEWPORTS.mobile2.styles.width,
  10
);
const TABLET_WIDTH = Number.parseInt(MINIMAL_VIEWPORTS.tablet.styles.width, 10);
const DESKTOP_FALLBACK_WIDTHS = [1200, 1280] as const;

function containedDialog(width: number) {
  return { width: width - 16, left: 8, right: width - 8 };
}

describe("AC-8 creation Storybook viewport contract", () => {
  it("pins the story widths to Storybook's named viewport presets", () => {
    expect(CreationStoryViewportWidth.mobile2).toBe(MOBILE_WIDTH);
    expect(CreationStoryViewportWidth.tablet).toBe(TABLET_WIDTH);
  });

  it("accepts the named mobile and tablet widths with their responsive controls", () => {
    expect(() =>
      assertCreationViewportMeasurement(CreationStoryViewport.Mobile, {
        browserWidth: MOBILE_WIDTH,
        dialogBounds: containedDialog(MOBILE_WIDTH),
        expandDisplay: "none",
      })
    ).not.toThrow();
    expect(() =>
      assertCreationViewportMeasurement(CreationStoryViewport.Narrow, {
        browserWidth: TABLET_WIDTH,
        dialogBounds: containedDialog(TABLET_WIDTH),
        expandDisplay: "inline-flex",
      })
    ).not.toThrow();
  });

  it("rejects addon-vitest's and the runner's desktop fallback for both responsive stories", () => {
    for (const viewport of [
      CreationStoryViewport.Mobile,
      CreationStoryViewport.Narrow,
    ]) {
      for (const browserWidth of DESKTOP_FALLBACK_WIDTHS) {
        expect(() =>
          assertCreationViewportMeasurement(viewport, {
            browserWidth,
            dialogBounds: containedDialog(browserWidth),
            expandDisplay: "inline-flex",
          })
        ).toThrow(`Expected ${viewport}`);
      }
    }
  });

  it("rejects a visible mobile Expand control and a clipped tablet dialog", () => {
    expect(() =>
      assertCreationViewportMeasurement(CreationStoryViewport.Mobile, {
        browserWidth: MOBILE_WIDTH,
        dialogBounds: containedDialog(MOBILE_WIDTH),
        expandDisplay: "inline-flex",
      })
    ).toThrow("Expand creator must be hidden");
    expect(() =>
      assertCreationViewportMeasurement(CreationStoryViewport.Narrow, {
        browserWidth: TABLET_WIDTH,
        dialogBounds: {
          width: TABLET_WIDTH,
          left: 8,
          right: TABLET_WIDTH + 8,
        },
        expandDisplay: "inline-flex",
      })
    ).toThrow("Creator is clipped");
  });
});
