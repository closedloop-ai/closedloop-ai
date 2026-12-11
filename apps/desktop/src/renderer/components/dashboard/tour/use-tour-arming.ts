import { DashboardTourStanding } from "@repo/app/onboarding/lib/dashboard-tour-completion";
import { useEffect, useRef } from "react";
import { DesktopAuthStatus } from "../../../../shared/contracts";
import { getBlockingOnboardingModalOpen } from "../../onboarding/blocking-onboarding-modal-store";
import { DesktopDashboardContent } from "../dashboard-state";
import {
  dashboardOnboardedStorageKey,
  writeFlag,
} from "../dashboard-storage-keys";
import { DASHBOARD_TOUR_EMPTY_HOLD_MARK } from "./tour-arm-witness";

const ARM_PLAN_BY_STANDING: Record<
  DashboardTourStanding,
  { fires: boolean; opensTour: boolean }
> = {
  [DashboardTourStanding.Done]: { fires: true, opensTour: false },
  [DashboardTourStanding.Owed]: { fires: true, opensTour: true },
  [DashboardTourStanding.Unread]: { fires: false, opensTour: false },
};

const DesktopTourArmAction = {
  Arm: "arm",
  Hold: "hold",
  Wait: "wait",
} as const;
type DesktopTourArmAction =
  (typeof DesktopTourArmAction)[keyof typeof DesktopTourArmAction];

const ARM_ACTION_BY_CONTENT: Record<
  DesktopDashboardContent,
  DesktopTourArmAction
> = {
  [DesktopDashboardContent.Loading]: DesktopTourArmAction.Wait,
  [DesktopDashboardContent.Error]: DesktopTourArmAction.Wait,
  [DesktopDashboardContent.Empty]: DesktopTourArmAction.Hold,
  [DesktopDashboardContent.RangeHidden]: DesktopTourArmAction.Hold,
  [DesktopDashboardContent.SyncOff]: DesktopTourArmAction.Hold,
  [DesktopDashboardContent.Ready]: DesktopTourArmAction.Arm,
};

export function useTourArming({
  blockingModalOpen,
  firstBeatReady,
  hasRenderedAnchor,
  runHasAnchoredBeat,
  firstLaunch,
  tourStanding,
  content,
  deferTour,
  completedRef,
  handoffPending,
  setTourActive,
}: {
  blockingModalOpen: boolean;
  firstBeatReady: boolean;
  handoffPending: boolean;
  hasRenderedAnchor: boolean;
  runHasAnchoredBeat: boolean;
  firstLaunch: boolean;
  tourStanding: DashboardTourStanding;
  content: DesktopDashboardContent;
  deferTour: () => void;
  completedRef: React.RefObject<boolean>;
  setTourActive: (v: boolean) => void;
}) {
  const deferredRef = useRef(false);
  const takeoverUpRef = useRef(false);
  const takeoverExitedRef = useRef(false);
  const firstBeatPending =
    !firstBeatReady && ARM_PLAN_BY_STANDING[tourStanding].opensTour;
  const armable = hasRenderedAnchor && !firstBeatPending;
  useEffect(() => {
    const held = syncTakeoverGate({
      blockingModalOpen,
      completedRef,
      handoffPending,
      takeoverExitedRef,
      takeoverUpRef,
    });
    if (held) {
      return;
    }
    if (completedRef.current) {
      return;
    }
    if (!(firstLaunch || takeoverExitedRef.current)) {
      completedRef.current = true;
      return;
    }
    const plan = ARM_PLAN_BY_STANDING[tourStanding];
    if (!plan.fires) {
      return;
    }
    const holdTour = () => {
      if (!deferredRef.current) {
        deferredRef.current = true;
        deferTour();
      }
    };
    const action = ARM_ACTION_BY_CONTENT[content];
    if (action === DesktopTourArmAction.Wait) {
      return;
    }
    if (action === DesktopTourArmAction.Hold) {
      holdTour();
      recordEmptyTourHold(content);
      return;
    }
    if (plan.opensTour && !runHasAnchoredBeat) {
      holdTour();
      return;
    }
    if (!armable) {
      return;
    }

    const arm = () => {
      if (completedRef.current) {
        return;
      }
      const anchor = document.querySelector<HTMLElement>("[data-tour]");
      const onScreen =
        document.visibilityState === "visible" && anchor?.offsetParent != null;
      if (!onScreen) {
        return;
      }
      if (blockingModalOpen || getBlockingOnboardingModalOpen()) {
        return;
      }
      completedRef.current = true;
      takeoverExitedRef.current = false;
      document.removeEventListener("visibilitychange", arm);
      writeFlag(dashboardOnboardedStorageKey);
      if (plan.opensTour) {
        setTourActive(true);
      }
    };

    arm();
    if (!completedRef.current) {
      document.addEventListener("visibilitychange", arm);
    }
    return () => {
      document.removeEventListener("visibilitychange", arm);
    };
  }, [
    armable,
    blockingModalOpen,
    handoffPending,
    runHasAnchoredBeat,
    firstLaunch,
    tourStanding,
    content,
    deferTour,
    completedRef,
    setTourActive,
  ]);
}

function syncTakeoverGate({
  blockingModalOpen,
  completedRef,
  handoffPending,
  takeoverExitedRef,
  takeoverUpRef,
}: {
  blockingModalOpen: boolean;
  completedRef: React.RefObject<boolean>;
  handoffPending: boolean;
  takeoverExitedRef: React.RefObject<boolean>;
  takeoverUpRef: React.RefObject<boolean>;
}): boolean {
  if (blockingModalOpen || getBlockingOnboardingModalOpen()) {
    takeoverUpRef.current = true;
    return true;
  }
  if (takeoverUpRef.current && handoffPending) {
    return true;
  }
  if (takeoverUpRef.current) {
    takeoverUpRef.current = false;
    takeoverExitedRef.current = true;
    completedRef.current = false;
  }
  return false;
}

const HANDOFF_PENDING_BY_STATUS: Record<DesktopAuthStatus, boolean> = {
  [DesktopAuthStatus.Loading]: false,
  [DesktopAuthStatus.SignedOut]: false,
  [DesktopAuthStatus.OpeningBrowser]: true,
  [DesktopAuthStatus.AwaitingRedirect]: true,
  [DesktopAuthStatus.Exchanging]: true,
  [DesktopAuthStatus.Authenticated]: false,
  [DesktopAuthStatus.RefreshFailed]: false,
};

export function isDesktopAuthHandoffPending(
  status: DesktopAuthStatus
): boolean {
  return HANDOFF_PENDING_BY_STATUS[status];
}

function recordEmptyTourHold(content: DesktopDashboardContent): void {
  if (content === DesktopDashboardContent.Empty) {
    performance.clearMarks?.(DASHBOARD_TOUR_EMPTY_HOLD_MARK);
    performance.mark?.(DASHBOARD_TOUR_EMPTY_HOLD_MARK);
  }
}
