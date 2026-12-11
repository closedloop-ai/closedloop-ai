"use client";

import { DASHBOARD_DESKTOP_FOCUS_FLAG_KEY } from "@repo/api/src/types/dashboard-desktop-focus-flag";
import { DESKTOP_LATEST_RELEASE_PAGE_URL } from "@repo/api/src/types/desktop-download";
import {
  WORKSPACE_MENU_ENTRY_LABEL,
  WorkspaceMenuEntryId,
} from "@repo/api/src/types/workspace-menu";
import { Button } from "@repo/design-system/components/ui/button";
import {
  isGatewayDetectionExhausted,
  useGatewayDetection,
} from "@repo/shared-platform/detection-store";
import { MonitorUpIcon } from "lucide-react";
import { useState } from "react";
import { useFeatureFlagGateOptional } from "../../shared/feature-flags/use-feature-flag-enabled";
import { useDesktopDetectionRecheck } from "../hooks/use-desktop-detection-recheck";
import { useDetectedDesktopOs } from "../hooks/use-detected-desktop-os";
import { openDesktopApp } from "../lib/desktop-deep-link-navigation";
import { DESKTOP_OPEN_LABEL } from "../lib/desktop-open-copy";
import { DEFAULT_DESKTOP_DOWNLOAD_HREFS } from "../lib/desktop-platform-availability";
import { DesktopDownloadAction } from "./desktop-download-action";
import {
  DesktopRecheckPhase,
  DesktopUndetectedNotice,
} from "./desktop-undetected-notice";

export function DesktopDownloadEmptyStateAction() {
  const focusRunningDesktop = useFeatureFlagGateOptional(
    DASHBOARD_DESKTOP_FOCUS_FLAG_KEY
  );
  const [downloadOfferedBeforeFlag, setDownloadOfferedBeforeFlag] =
    useState(false);
  const offeringDownloadBeforeFlag =
    focusRunningDesktop.isReady && !focusRunningDesktop.isResolved;
  if (offeringDownloadBeforeFlag && !downloadOfferedBeforeFlag) {
    setDownloadOfferedBeforeFlag(true);
  }
  if (!focusRunningDesktop.isReady) {
    return null;
  }

  return (
    <div className="mx-auto w-full max-w-sm">
      {focusRunningDesktop.enabled ? (
        <RunningDesktopAwareAction
          keepDownloadWhileProbing={downloadOfferedBeforeFlag}
        />
      ) : (
        <DownloadOffer />
      )}
    </div>
  );
}

// A flag that resolves after the deadline already showed the download; keep it
// on screen while the probe runs so the card swaps at most once, to Open.
function RunningDesktopAwareAction({
  keepDownloadWhileProbing,
}: {
  keepDownloadWhileProbing: boolean;
}) {
  const detection = useGatewayDetection(true);
  const { onRecheck, phase } = useDesktopDetectionRecheck(detection.detected);

  if (detection.detected) {
    return (
      <Button className="w-full" onClick={openDesktopApp} size="lg">
        <MonitorUpIcon />
        {DESKTOP_OPEN_LABEL}
      </Button>
    );
  }

  const absenceEstablished =
    isGatewayDetectionExhausted(detection) ||
    phase !== DesktopRecheckPhase.Idle;

  return (
    <>
      {absenceEstablished || keepDownloadWhileProbing ? (
        <DownloadOffer />
      ) : null}
      <DesktopUndetectedNotice
        detectionExhausted={absenceEstablished}
        latestVersion={null}
        onRecheck={onRecheck}
        phase={phase}
        runningVersion={detection.version}
      />
    </>
  );
}

function DownloadOffer() {
  const detectedOs = useDetectedDesktopOs();

  return (
    <DesktopDownloadAction
      detectedOs={detectedOs}
      downloaded={false}
      downloadHrefs={DEFAULT_DESKTOP_DOWNLOAD_HREFS}
      noInstallerAction={<DesktopReleasePageAction />}
      onDownload={noteDownload}
      postInstallAction={<DesktopReleasePageAction />}
    />
  );
}

function DesktopReleasePageAction() {
  return (
    <Button asChild className="w-full" size="lg" variant="outline">
      <a
        href={DESKTOP_LATEST_RELEASE_PAGE_URL}
        rel="noreferrer"
        target="_blank"
      >
        {WORKSPACE_MENU_ENTRY_LABEL[WorkspaceMenuEntryId.DownloadDesktop]}
      </a>
    </Button>
  );
}

function noteDownload() {
  return;
}
