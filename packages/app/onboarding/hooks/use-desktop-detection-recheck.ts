"use client";

import { rearmGatewayDetection } from "@repo/shared-platform/detection-store";
import { useEffect, useRef, useState } from "react";
import { DesktopRecheckPhase } from "../components/desktop-undetected-notice";

const RECHECK_MIN_FEEDBACK_MS = 1200;

export function useDesktopDetectionRecheck(detected: boolean): {
  onRecheck: () => void;
  phase: DesktopRecheckPhase;
} {
  const [phase, setPhase] = useState<DesktopRecheckPhase>(
    DesktopRecheckPhase.Idle
  );
  const recheckTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (recheckTimerRef.current) {
        clearTimeout(recheckTimerRef.current);
      }
    },
    []
  );

  useEffect(() => {
    if (detected) {
      setPhase(DesktopRecheckPhase.Idle);
    }
  }, [detected]);

  const onRecheck = () => {
    setPhase(DesktopRecheckPhase.Checking);
    rearmGatewayDetection({ userInitiated: true });
    if (recheckTimerRef.current) {
      clearTimeout(recheckTimerRef.current);
    }
    recheckTimerRef.current = setTimeout(() => {
      setPhase((previous) =>
        previous === DesktopRecheckPhase.Checking
          ? DesktopRecheckPhase.StillAbsent
          : previous
      );
    }, RECHECK_MIN_FEEDBACK_MS);
  };

  return { onRecheck, phase };
}
