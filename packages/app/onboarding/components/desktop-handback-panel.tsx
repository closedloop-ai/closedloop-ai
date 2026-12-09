"use client";

import { Button } from "@repo/design-system/components/ui/button";
import {
  isGatewayDetectionExhausted,
  useGatewayDetection,
} from "@repo/shared-platform/detection-store";
import { Loader2Icon, MonitorUpIcon } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { useDesktopDetectionRecheck } from "../hooks/use-desktop-detection-recheck";
import { openDesktopApp } from "../lib/desktop-deep-link-navigation";
import { DESKTOP_OPEN_LABEL } from "../lib/desktop-open-copy";
import { DesktopUndetectedNotice } from "./desktop-undetected-notice";

const HANDBACK_UNCONFIRMED_MS = 6000;

const HandbackAttempt = {
  Untried: "untried",
  Unconfirmed: "unconfirmed",
  Unanswered: "unanswered",
  Landed: "landed",
} as const;
type HandbackAttempt = (typeof HandbackAttempt)[keyof typeof HandbackAttempt];

const OPENING_LABEL = "Opening the desktop app";
const UNANSWERED_COPY =
  "The desktop app is running in the background, switch to it now.";
const DETECTED_COPY = "Pick up where you left off in the desktop app";

export function DesktopHandbackPanel({
  instructWhileProbing = false,
  latestVersion = null,
}: {
  readonly instructWhileProbing?: boolean;
  readonly latestVersion?: string | null;
}) {
  const detection = useGatewayDetection(true, { fastPoll: true });
  const { onRecheck, phase } = useDesktopDetectionRecheck(detection.detected);
  const [attempt, setAttempt] = useState<HandbackAttempt>(
    HandbackAttempt.Untried
  );

  const detectionExhausted =
    instructWhileProbing || isGatewayDetectionExhausted(detection);

  useEffect(() => {
    if (!detection.detected) {
      return;
    }
    setAttempt((previous) =>
      previous === HandbackAttempt.Unanswered
        ? HandbackAttempt.Untried
        : previous
    );
  }, [detection.detected]);

  useEffect(() => {
    const watching =
      attempt === HandbackAttempt.Untried ||
      attempt === HandbackAttempt.Unconfirmed;
    if (!(detection.detected && watching)) {
      return;
    }
    const timeoutId = setTimeout(() => {
      if (globalThis.document.visibilityState === "hidden") {
        return;
      }
      setAttempt(HandbackAttempt.Unanswered);
    }, HANDBACK_UNCONFIRMED_MS);
    const onVisibilityChange = () => {
      if (globalThis.document.visibilityState === "hidden") {
        setAttempt(HandbackAttempt.Landed);
      }
    };
    globalThis.document.addEventListener(
      "visibilitychange",
      onVisibilityChange
    );
    return () => {
      clearTimeout(timeoutId);
      globalThis.document.removeEventListener(
        "visibilitychange",
        onVisibilityChange
      );
    };
  }, [attempt, detection.detected]);

  const onFire = useCallback(() => {
    setAttempt(HandbackAttempt.Unconfirmed);
    openDesktopApp();
  }, []);

  if (!detection.detected) {
    return (
      <DesktopUndetectedNotice
        detectionExhausted={detectionExhausted}
        latestVersion={latestVersion}
        onRecheck={onRecheck}
        phase={phase}
        runningVersion={detection.version}
      />
    );
  }

  if (
    attempt === HandbackAttempt.Untried ||
    attempt === HandbackAttempt.Landed
  ) {
    return null;
  }

  return <DesktopHandbackAction attempt={attempt} onFire={onFire} />;
}

function DesktopHandbackAction({
  attempt,
  onFire,
}: {
  readonly attempt: HandbackAttempt;
  readonly onFire: () => void;
}) {
  const pending = attempt === HandbackAttempt.Unconfirmed;

  return (
    <div aria-live="polite" className="mt-4 flex flex-col gap-2">
      <p className="text-muted-foreground text-sm">
        {attempt === HandbackAttempt.Unanswered
          ? UNANSWERED_COPY
          : DETECTED_COPY}
      </p>
      <Button className="w-full" disabled={pending} onClick={onFire}>
        {pending ? <Loader2Icon className="animate-spin" /> : <MonitorUpIcon />}
        {pending ? OPENING_LABEL : DESKTOP_OPEN_LABEL}
      </Button>
    </div>
  );
}
