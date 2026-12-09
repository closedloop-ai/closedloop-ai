import { DashboardTourStanding } from "@repo/app/onboarding/lib/dashboard-tour-completion";
import { renderHook } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubLocalStorage } from "../../../../__tests__/local-storage-stub";
import {
  getBlockingOnboardingModalOpen,
  setBlockingOnboardingModalOpen,
} from "../../../onboarding/blocking-onboarding-modal-store";
import { DesktopDashboardContent } from "../../dashboard-state";
import {
  DASHBOARD_FLAG_SET,
  dashboardOnboardedStorageKey,
} from "../../dashboard-storage-keys";
import { useTourArming } from "../use-tour-arming";

describe("useTourArming non-overlap with the blocking onboarding modal", () => {
  beforeEach(() => {
    stubLocalStorage();
    setBlockingOnboardingModalOpen(false);
    visibility = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => visibility,
    });
    vi.spyOn(HTMLElement.prototype, "offsetParent", "get").mockImplementation(
      () => document.body
    );
    anchor = document.createElement("div");
    anchor.setAttribute("data-tour", "sessions");
    document.body.append(anchor);
  });

  afterEach(() => {
    anchor.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    setBlockingOnboardingModalOpen(false);
    Reflect.deleteProperty(document, "visibilityState");
  });

  it("opens nothing while the modal is up and opens on the very next commit once it closes", () => {
    const arm = renderArm({ blockingModalOpen: true });

    expect(getBlockingOnboardingModalOpen()).toBe(true);
    expect(arm.setTourActive).not.toHaveBeenCalled();
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();

    arm.setModalOpen(false);

    expect(arm.setTourActive).toHaveBeenCalledWith(true);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe(
      DASHBOARD_FLAG_SET
    );
  });

  it("refuses a prop that says the modal is closed while the store says it is up", () => {
    const arm = renderArm({ blockingModalOpen: false, storeOpen: true });

    expect(arm.setTourActive).not.toHaveBeenCalled();
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();

    arm.setModalOpen(true);
    arm.setModalOpen(false);

    expect(arm.setTourActive).toHaveBeenCalledWith(true);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe(
      DASHBOARD_FLAG_SET
    );
  });

  it("waits on an unread standing rather than folding it, and opens once it resolves to owed", () => {
    const arm = renderArm({
      blockingModalOpen: false,
      tourStanding: DashboardTourStanding.Unread,
    });

    expect(arm.setTourActive).not.toHaveBeenCalled();
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();

    arm.setStanding(DashboardTourStanding.Owed);

    expect(arm.setTourActive).toHaveBeenCalledWith(true);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe(
      DASHBOARD_FLAG_SET
    );
  });

  it("records no deferral while the modal is up, and defers without spending the latch once it closes", () => {
    const arm = renderArm({
      blockingModalOpen: true,
      content: DesktopDashboardContent.Empty,
    });

    expect(arm.deferTour).not.toHaveBeenCalled();

    arm.setModalOpen(false);

    expect(arm.deferTour).toHaveBeenCalledTimes(1);
    expect(arm.setTourActive).not.toHaveBeenCalled();
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();
  });

  it("holds the shot while the redeem is in flight, and arms once onboarding is really over", () => {
    const arm = renderArm({ blockingModalOpen: true });

    arm.setHandoffPending(true);
    arm.setModalOpen(false);

    expect(arm.setTourActive).not.toHaveBeenCalled();
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();

    arm.setHandoffPending(false);

    expect(arm.setTourActive).toHaveBeenCalledWith(true);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe(
      DASHBOARD_FLAG_SET
    );
  });

  it("still has its shot when the takeover comes back for Choose organization", () => {
    const arm = renderArm({
      blockingModalOpen: true,
      tourStanding: DashboardTourStanding.Unread,
    });

    arm.setHandoffPending(true);
    arm.setModalOpen(false);
    arm.setHandoffPending(false);
    arm.setModalOpen(true);

    expect(arm.setTourActive).not.toHaveBeenCalled();
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBeNull();

    arm.setStanding(DashboardTourStanding.Owed);
    arm.setModalOpen(false);

    expect(arm.setTourActive).toHaveBeenCalledWith(true);
  });

  it("arms immediately when no modal is covering the page", () => {
    const arm = renderArm({ blockingModalOpen: false });

    expect(arm.setTourActive).toHaveBeenCalledWith(true);
    expect(localStorage.getItem(dashboardOnboardedStorageKey)).toBe(
      DASHBOARD_FLAG_SET
    );
  });
});

let anchor: HTMLElement;
let visibility: DocumentVisibilityState;

function renderArm({
  blockingModalOpen,
  content = DesktopDashboardContent.Ready,
  handoffPending = false,
  storeOpen = blockingModalOpen,
  tourStanding = DashboardTourStanding.Owed,
}: {
  blockingModalOpen: boolean;
  handoffPending?: boolean;
  content?: DesktopDashboardContent;
  storeOpen?: boolean;
  tourStanding?: DashboardTourStanding;
}) {
  const setTourActive = vi.fn();
  const deferTour = vi.fn();
  let modalOpen = blockingModalOpen;
  let standing = tourStanding;
  let pending = handoffPending;
  setBlockingOnboardingModalOpen(storeOpen);

  const view = renderHook(() => {
    const completedRef = useRef(false);
    useTourArming({
      blockingModalOpen: modalOpen,
      firstBeatReady: true,
      handoffPending: pending,
      hasRenderedAnchor: true,
      runHasAnchoredBeat: true,
      firstLaunch: true,
      tourStanding: standing,
      content,
      deferTour,
      completedRef,
      setTourActive,
    });
  });

  return {
    deferTour,
    setTourActive,
    setModalOpen(open: boolean) {
      modalOpen = open;
      setBlockingOnboardingModalOpen(open);
      view.rerender();
    },
    setStanding(next: DashboardTourStanding) {
      standing = next;
      view.rerender();
    },
    setHandoffPending(next: boolean) {
      pending = next;
      view.rerender();
    },
  };
}
