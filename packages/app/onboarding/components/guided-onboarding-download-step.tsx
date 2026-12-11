"use client";

import { DESKTOP_DEEP_LINK_URL } from "@repo/api/src/types/desktop-deep-link";
import { OnboardingPhase } from "@repo/api/src/types/onboarding-phase";
import { Button } from "@repo/design-system/components/ui/button";
import { CheckIcon, MonitorIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { useDetectedDesktopOs } from "../hooks/use-detected-desktop-os";
import {
  DESKTOP_DOWNLOAD_DESCRIPTION,
  DESKTOP_DOWNLOAD_EYEBROW,
  DESKTOP_DOWNLOAD_TITLE,
} from "../lib/desktop-download-copy";
import type {
  DesktopDownloadHrefs,
  DesktopOs,
} from "../lib/desktop-platform-availability";
import { contactHref } from "../lib/legal-links";
import { DesktopDownloadAction } from "./desktop-download-action";
import { DesktopHandbackPanel } from "./desktop-handback-panel";
import {
  GuidedOnboardingBackButton,
  GuidedOnboardingStepLayout,
} from "./guided-onboarding-step-layout";
import type { GuidedOnboardingPhaseSource } from "./guided-onboarding-types";

type GuidedOnboardingDownloadStepProps = {
  annotation?: ReactNode;
  brand: ReactNode;

  downloadHrefs: DesktopDownloadHrefs;
  downloaded: boolean;
  /**
   * While true, `Continue` and `Switch to Desktop` are not rendered; the
   * installer action (even after a download, when `downloaded` would swap it
   * for Continue) and Back remain (ISS-14953, PRD-856 A1.1).
   */
  awaitingSyncedSession: boolean;

  desktopAppRunning: boolean;

  platformOverride?: DesktopOs;

  installerGapFollowUp?: (os: DesktopOs) => ReactNode;
  onBack?: () => void;
  onContinue: () => void;
  onDownload: () => void;
};

export function GuidedOnboardingDownloadStep({
  annotation,
  awaitingSyncedSession,
  brand,
  desktopAppRunning,
  downloadHrefs,
  downloaded,
  installerGapFollowUp,
  onBack,
  onContinue,
  onDownload,
  platformOverride,
}: GuidedOnboardingDownloadStepProps) {
  const ownDetectedOs = useDetectedDesktopOs();

  const detectedOs = platformOverride ?? ownDetectedOs;

  return (
    <GuidedOnboardingStepLayout
      annotation={annotation}
      body={
        <div className="mx-auto mt-10 w-full max-w-sm text-center">
          {desktopAppRunning && !awaitingSyncedSession ? (
            <GuidedOnboardingSwitchToDesktopButton onContinue={onContinue} />
          ) : null}
          <DesktopDownloadAction
            detectedOs={detectedOs}
            downloaded={downloaded && !awaitingSyncedSession}
            downloadHrefs={downloadHrefs}
            installerGapFollowUp={(os) => (
              <>
                {installerGapFollowUp?.(os)}
                <GuidedOnboardingContactUsLink />
              </>
            )}
            onDownload={onDownload}
            postInstallAction={
              <GuidedOnboardingContinueButton onContinue={onContinue} />
            }
          />
          {awaitingSyncedSession && downloaded ? (
            <DesktopHandbackPanel instructWhileProbing />
          ) : null}
        </div>
      }
      brand={brand}
      description={DESKTOP_DOWNLOAD_DESCRIPTION}
      eyebrow={DESKTOP_DOWNLOAD_EYEBROW}
      footer={<GuidedOnboardingBackButton onBack={onBack} />}
      title={DESKTOP_DOWNLOAD_TITLE}
    />
  );
}

function GuidedOnboardingContactUsLink() {
  return (
    <Button asChild className="w-full" size="lg" variant="outline">
      <a href={contactHref()} rel="noreferrer" target="_blank">
        Contact us
      </a>
    </Button>
  );
}

function GuidedOnboardingContinueButton({
  onContinue,
}: {
  readonly onContinue: () => void;
}) {
  return (
    <Button className="w-full" onClick={onContinue} size="lg" type="button">
      <CheckIcon />
      Continue
    </Button>
  );
}

export function selectDownloadStepProps(
  source: GuidedOnboardingPhaseSource
): ComponentProps<typeof GuidedOnboardingDownloadStep> {
  const onContinue = source.onContinueFromDownload ?? source.onComplete;
  return {
    annotation: source.annotations[OnboardingPhase.DownloadDesktop],
    awaitingSyncedSession: source.awaitingSyncedSession ?? false,
    brand: source.brand,
    desktopAppRunning: source.desktopAppRunning ?? false,
    downloadHrefs: source.downloadHrefs,
    downloaded: source.desktopAppDownloaded,
    installerGapFollowUp: source.installerGapFollowUp,
    onBack: source.onBack,
    onContinue,
    onDownload: source.onDownloadApp ?? onContinue,
    platformOverride: source.platformOverride,
  };
}

function GuidedOnboardingSwitchToDesktopButton({
  onContinue,
}: {
  readonly onContinue: () => void;
}) {
  return (
    <Button
      className="mb-3 w-full"
      onClick={() => {
        globalThis.location.href = DESKTOP_DEEP_LINK_URL;
        onContinue();
      }}
      size="lg"
      type="button"
    >
      <MonitorIcon />
      Switch to Desktop
    </Button>
  );
}
