// @vitest-environment jsdom

/**
 * ISS-14953 (PRD-856 A1.1): while a first user's organization has no synced
 * session, the Web download step keeps the installer action and Back and renders
 * neither `Continue` nor `Switch to Desktop`.
 */

import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  Dialog,
  DialogContent,
} from "@repo/design-system/components/ui/dialog";
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../hooks/use-detected-desktop-os", () => ({
  useDetectedDesktopOs: () => "mac",
}));
const detectionState = vi.hoisted(() => ({ exhausted: true }));
vi.mock("@repo/shared-platform/detection-store", () => ({
  isGatewayDetectionExhausted: () => detectionState.exhausted,
  rearmGatewayDetection: vi.fn(),
  useGatewayDetection: () => ({
    checkedAt: 1,
    detected: false,
    loading: false,
    version: null,
  }),
}));

import { DesktopOs } from "../../lib/desktop-platform-availability";
import { GuidedOnboardingDownloadStep } from "../guided-onboarding-download-step";

const DOWNLOAD_HREFS = {
  [DesktopOs.Linux]: "https://downloads.test/Closedloop-linux-x64.AppImage",
  [DesktopOs.Mac]: "https://downloads.test/Closedloop-universal.dmg",
  [DesktopOs.Windows]: null,
} as const;

const INSTALL_NAME = /Download .* Desktop App/;
const CONTINUE_NAME = "Continue";
const SWITCH_NAME = "Switch to Desktop";
const BACK_NAME = /back/i;
const INSTALL_AND_OPEN_DESKTOP = /install or open closedloop desktop/i;

function renderStep(
  overrides: Partial<Parameters<typeof GuidedOnboardingDownloadStep>[0]>
) {
  const props = {
    awaitingSyncedSession: false,
    brand: <span>Closedloop.ai</span>,
    desktopAppRunning: false,
    downloadHrefs: DOWNLOAD_HREFS,
    downloaded: false,
    onBack: vi.fn(),
    onContinue: vi.fn(),
    onDownload: vi.fn(),
    ...overrides,
  };
  render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      <Dialog open>
        <DialogContent showCloseButton={false}>
          <GuidedOnboardingDownloadStep {...props} />
        </DialogContent>
      </Dialog>
    </FeatureFlagAdapterProvider>
  );
  return props;
}

describe("GuidedOnboardingDownloadStep while a first user awaits a synced session", () => {
  it("keeps the installer and Back, and renders no Continue or Switch to Desktop, even after a download on a running Desktop", () => {
    renderStep({
      awaitingSyncedSession: true,
      desktopAppRunning: true,
      downloaded: true,
    });

    expect(screen.getByRole("link", { name: INSTALL_NAME })).toBeTruthy();
    expect(screen.getByRole("button", { name: BACK_NAME })).toBeTruthy();
    expect(screen.queryByRole("button", { name: CONTINUE_NAME })).toBeNull();
    expect(screen.queryByRole("button", { name: SWITCH_NAME })).toBeNull();
  });

  it("still reports the installer click", () => {
    const { onDownload } = renderStep({ awaitingSyncedSession: true });
    const link = screen.getByRole("link", { name: INSTALL_NAME });
    link.addEventListener("click", (event) => event.preventDefault());

    fireEvent.click(link);

    expect(onDownload).toHaveBeenCalledOnce();
  });

  it("offers Continue and Switch to Desktop once nothing is awaited", () => {
    renderStep({
      awaitingSyncedSession: false,
      desktopAppRunning: true,
      downloaded: true,
    });

    expect(screen.getByRole("button", { name: CONTINUE_NAME })).toBeTruthy();
    expect(screen.getByRole("button", { name: SWITCH_NAME })).toBeTruthy();
  });
});

describe("GuidedOnboardingDownloadStep after the installer click while held (ISS-11260)", () => {
  beforeEach(() => {
    detectionState.exhausted = true;
  });

  it("tells the reader to install and open Desktop", () => {
    renderStep({ awaitingSyncedSession: true, downloaded: true });

    expect(screen.getByText(INSTALL_AND_OPEN_DESKTOP)).toBeTruthy();
    expect(screen.getByRole("link", { name: INSTALL_NAME })).toBeTruthy();
  });

  it("keeps the install and open instruction on screen while detection is still running", () => {
    detectionState.exhausted = false;
    renderStep({ awaitingSyncedSession: true, downloaded: true });

    expect(screen.getByText(INSTALL_AND_OPEN_DESKTOP)).toBeTruthy();
  });

  it("says nothing about Desktop before the installer is clicked", () => {
    renderStep({ awaitingSyncedSession: true, downloaded: false });

    expect(screen.getByRole("link", { name: INSTALL_NAME })).toBeTruthy();
    expect(screen.queryByText(INSTALL_AND_OPEN_DESKTOP)).toBeNull();
  });

  it("leaves a released step to its own Continue", () => {
    renderStep({ awaitingSyncedSession: false, downloaded: true });

    expect(screen.getByRole("button", { name: CONTINUE_NAME })).toBeTruthy();
    expect(screen.queryByText(INSTALL_AND_OPEN_DESKTOP)).toBeNull();
  });
});
