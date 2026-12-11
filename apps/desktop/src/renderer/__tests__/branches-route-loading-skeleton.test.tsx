import { CardDensity } from "@closedloop-ai/design-system/components/ui/card-density";
import {
  restoreTrackStub,
  stubTrackGap,
  stubTrackWidth,
  type TrackStubDescriptors,
} from "@repo/app/shared/components/__tests__/summary-card-track-stub";
import { screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  renderDesktopApp,
  setupAppShellSuite,
  TEST_TIMEOUT_MS,
} from "./app-shell-harness";

const branchesGate = vi.hoisted(() => {
  const gate = {
    settled: false,
    promise: Promise.resolve<void>(undefined),
    release: () => {},
    reset() {
      gate.settled = false;
      gate.promise = new Promise<void>((resolve) => {
        gate.release = resolve;
      });
    },
  };
  gate.reset();
  return gate;
});

vi.mock("../components/branches/branches-view", () => ({
  BranchesView: () => {
    if (!branchesGate.settled) {
      throw branchesGate.promise;
    }
    return <div data-testid="mock-branches-view">Branches loaded</div>;
  },
}));

vi.mock("../components/UpdateBanner", () => ({
  UpdateBanner: () => null,
}));

describe("Branches route initial navigation", () => {
  setupAppShellSuite();

  beforeEach(() => {
    branchesGate.reset();
  });

  it(
    "shows the branches skeleton, not a blank Loading… canvas, while the chunk loads",
    async () => {
      renderDesktopApp("#/branches");

      expect(
        await screen.findByTestId("branches-loading-skeleton")
      ).toBeDefined();
      expect(screen.queryByText("Loading...")).toBeNull();
      expect(screen.queryByTestId("mock-branches-view")).toBeNull();

      branchesGate.settled = true;
      branchesGate.release();
      expect(await screen.findByTestId("mock-branches-view")).toBeDefined();
      expect(screen.queryByTestId("branches-loading-skeleton")).toBeNull();
    },
    TEST_TIMEOUT_MS
  );
});

describe("Branches route skeleton density (ISS-10540)", () => {
  const ROOMY_PAIRED_TRACK_WIDTH = 600;
  let trackStub: TrackStubDescriptors | undefined;

  setupAppShellSuite();

  beforeEach(() => {
    branchesGate.reset();
    trackStub = stubTrackGap();
    stubTrackWidth(ROOMY_PAIRED_TRACK_WIDTH);
  });

  afterEach(() => {
    if (trackStub) {
      restoreTrackStub(trackStub);
      trackStub = undefined;
    }
  });

  it(
    "pins the skeleton strip Compact at a track where the measurement resolves Comfortable",
    async () => {
      renderDesktopApp("#/branches");

      const skeleton = await screen.findByTestId("branches-loading-skeleton");
      const row = skeleton.querySelector<HTMLElement>("[data-density]");
      expect(row).not.toBeNull();
      expect(row?.dataset.density).toBe(CardDensity.Compact);
    },
    TEST_TIMEOUT_MS
  );
});
