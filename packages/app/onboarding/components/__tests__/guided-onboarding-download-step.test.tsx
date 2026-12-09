// @vitest-environment jsdom

import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import {
  Dialog,
  DialogContent,
} from "@repo/design-system/components/ui/dialog";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  detectedOs: null as string | null,
}));
vi.mock("../../hooks/use-detected-desktop-os", () => ({
  useDetectedDesktopOs: () => mocks.detectedOs,
}));

import { DESKTOP_DEEP_LINK_URL } from "@repo/api/src/types/desktop-deep-link";
import {
  DesktopOs,
  DetectedPlatform,
  describeDesktopInstallerGap,
} from "../../lib/desktop-platform-availability";
import {
  GuidedOnboardingDownloadStep,
  selectDownloadStepProps,
} from "../guided-onboarding-download-step";

const DOWNLOAD_HREFS = {
  [DesktopOs.Linux]: "https://downloads.test/Closedloop-linux-x64.AppImage",
  [DesktopOs.Mac]: "https://downloads.test/Closedloop-universal.dmg",
  [DesktopOs.Windows]: null,
} as const;

const INSTALL_NAME = /Download .* Desktop App/;
const BACK_NAME = /back/i;
const FOLLOW_UP_TEXT = /^follow-up:/;

const REMOVED_SKIP_NAME = /skip for now/i;
const REMOVED_CONTINUE_WITHOUT_INSTALLING_NAME = /continue without installing/i;
const REMOVED_SKIP_UNAVAILABLE_LINE = "Skipping this step isn't available yet.";

const CONTACT_US_NAME = "Contact us";
const WEB_ORIGIN = "https://web.test";
const CONTACT_HREF = "https://web.test/contact";

const EVERY_PLATFORM_READ = [
  null,
  DesktopOs.Mac,
  DesktopOs.Linux,
  DesktopOs.Windows,
  DetectedPlatform.Unrecognized,
] as const;

function renderStep(
  overrides: Partial<Parameters<typeof GuidedOnboardingDownloadStep>[0]> = {}
) {
  return renderStepOnPlatform("mac", overrides);
}

const WINDOWS_GAP_HEADLINE = "Not available for Windows yet";
const WINDOWS_INSTALLER_CLAIM = "Windows · x64 installer";
const MAC_INSTALLER_DETAIL = "macOS · Universal installer";

function renderStepOnPlatform(
  detectedOs: string | null,
  overrides: Partial<Parameters<typeof GuidedOnboardingDownloadStep>[0]> = {}
) {
  mocks.detectedOs = detectedOs;
  const props = {
    awaitingSyncedSession: false,
    brand: <span>Closedloop.ai</span>,
    desktopAppRunning: false,
    downloadHrefs: DOWNLOAD_HREFS,
    downloaded: false,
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

const originalWebUrl = process.env.NEXT_PUBLIC_WEB_URL;

beforeEach(() => {
  process.env.NEXT_PUBLIC_WEB_URL = WEB_ORIGIN;
});

afterEach(() => {
  if (originalWebUrl === undefined) {
    Reflect.deleteProperty(process.env, "NEXT_PUBLIC_WEB_URL");
  } else {
    process.env.NEXT_PUBLIC_WEB_URL = originalWebUrl;
  }
});

describe("GuidedOnboardingDownloadStep has no exit past the step (ISS-14381)", () => {
  it.each(EVERY_PLATFORM_READ)(
    "renders neither removed exit when the platform read is %s",
    (detectedOs) => {
      renderStepOnPlatform(detectedOs, { onBack: vi.fn() });

      expect(
        screen.queryByRole("button", { name: REMOVED_SKIP_NAME })
      ).toBeNull();
      expect(
        screen.queryByRole("button", {
          name: REMOVED_CONTINUE_WITHOUT_INSTALLING_NAME,
        })
      ).toBeNull();
      expect(screen.queryByText(REMOVED_SKIP_UNAVAILABLE_LINE)).toBeNull();
    }
  );

  it("renders no forward control before the platform is known", () => {
    renderStepOnPlatform(null);

    expect(screen.queryByRole("link", { name: INSTALL_NAME })).toBeNull();
    expect(screen.queryByText(MAC_INSTALLER_DETAIL)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("claims no platform gap it has not measured", () => {
    renderStepOnPlatform(null);

    expect(screen.queryByText(WINDOWS_GAP_HEADLINE)).toBeNull();
    expect(screen.queryByRole("link", { name: CONTACT_US_NAME })).toBeNull();
  });
});

describe("GuidedOnboardingDownloadStep on a platform with no installer", () => {
  it("states the gap and offers no installer link on Windows", () => {
    renderStepOnPlatform(DesktopOs.Windows);

    expect(screen.getByText(WINDOWS_GAP_HEADLINE)).not.toBeNull();
    expect(screen.queryByRole("link", { name: INSTALL_NAME })).toBeNull();
    expect(screen.queryByText(WINDOWS_INSTALLER_CLAIM)).toBeNull();
  });

  it("offers Contact us to the marketing contact page in a new tab", () => {
    renderStepOnPlatform(DesktopOs.Windows);

    const contact = screen.getByRole("link", { name: CONTACT_US_NAME });

    expect(contact.getAttribute("href")).toBe(CONTACT_HREF);
    expect(contact.getAttribute("target")).toBe("_blank");
  });

  it("offers no forward control, and Contact us neither completes nor skips", () => {
    const { onContinue, onDownload } = renderStepOnPlatform(DesktopOs.Windows);

    expect(screen.queryByRole("button")).toBeNull();

    fireEvent.click(screen.getByRole("link", { name: CONTACT_US_NAME }));

    expect(onContinue).not.toHaveBeenCalled();
    expect(onDownload).not.toHaveBeenCalled();
  });

  it("still renders the host's follow-up alongside Contact us", () => {
    renderStepOnPlatform(DesktopOs.Windows, {
      installerGapFollowUp: (os) => <p>{`follow-up:${os}`}</p>,
    });

    expect(screen.getByText(`follow-up:${DesktopOs.Windows}`)).toBeTruthy();
    expect(screen.getByRole("link", { name: CONTACT_US_NAME })).toBeTruthy();
  });

  it.each([DesktopOs.Mac, DesktopOs.Linux])(
    "does not offer Contact us on %s, which has an installer",
    (os) => {
      renderStepOnPlatform(os);

      expect(screen.getByRole("link", { name: INSTALL_NAME })).not.toBeNull();
      expect(screen.queryByRole("link", { name: CONTACT_US_NAME })).toBeNull();
    }
  );

  it("leaves macOS on the download it can actually use", () => {
    renderStepOnPlatform(DesktopOs.Mac);

    const link = screen.getByRole("link", { name: INSTALL_NAME });

    expect(link.getAttribute("href")).toBe(DOWNLOAD_HREFS[DesktopOs.Mac]);
    expect(screen.queryByText(WINDOWS_GAP_HEADLINE)).toBeNull();
  });

  it("leaves Linux on its AppImage", () => {
    renderStepOnPlatform(DesktopOs.Linux);

    expect(
      screen.getByRole("link", { name: INSTALL_NAME }).getAttribute("href")
    ).toBe(DOWNLOAD_HREFS[DesktopOs.Linux]);
  });
});

describe("GuidedOnboardingDownloadStep ways forward", () => {
  it("advances the wizard from the install anchor", () => {
    const { onDownload } = renderStep();

    fireEvent.click(screen.getByRole("link", { name: INSTALL_NAME }));

    expect(onDownload).toHaveBeenCalledOnce();
  });

  it("offers Continue alone after the app is downloaded, and it advances", () => {
    const { onContinue } = renderStep({ downloaded: true });

    expect(screen.queryByRole("link", { name: INSTALL_NAME })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Continue" }));

    expect(onContinue).toHaveBeenCalledOnce();
  });

  it("renders Back when the host supplies it, and it goes back", () => {
    const onBack = vi.fn();
    renderStep({ onBack });

    fireEvent.click(screen.getByRole("button", { name: BACK_NAME }));

    expect(onBack).toHaveBeenCalledOnce();
  });
});

describe("GuidedOnboardingDownloadStep on an unpublished platform it thinks is installed", () => {
  it("never prints an installer claim the availability record contradicts", () => {
    renderStepOnPlatform(DesktopOs.Windows, { downloaded: true });

    expect(screen.queryByText(WINDOWS_INSTALLER_CLAIM)).toBeNull();
    expect(screen.getByText(WINDOWS_GAP_HEADLINE)).not.toBeNull();
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
  });
});

describe("GuidedOnboardingDownloadStep keeps the platform line on every arm", () => {
  it("still names the platform after the app is downloaded", () => {
    renderStepOnPlatform("mac", { downloaded: true });

    expect(screen.getByRole("button", { name: "Continue" })).not.toBeNull();
    expect(screen.getByText(MAC_INSTALLER_DETAIL)).not.toBeNull();
  });

  it("names the platform beside the download it is offering", () => {
    renderStepOnPlatform("mac");

    expect(screen.getByText(MAC_INSTALLER_DETAIL)).not.toBeNull();
  });
});

const LINUX_GAP_HEADLINE = describeDesktopInstallerGap(
  DesktopOs.Linux
).headline;
const MAC_INSTALL_NAME = "Download Mac Desktop App";
const LINUX_INSTALL_NAME = "Download Linux Desktop App";

describe("GuidedOnboardingDownloadStep on an agent it could not identify", () => {
  it("offers every platform rather than guessing one", () => {
    renderStepOnPlatform(DetectedPlatform.Unrecognized);

    expect(
      screen.getByRole("link", { name: MAC_INSTALL_NAME }).getAttribute("href")
    ).toBe(DOWNLOAD_HREFS[DesktopOs.Mac]);
    expect(
      screen
        .getByRole("link", { name: LINUX_INSTALL_NAME })
        .getAttribute("href")
    ).toBe(DOWNLOAD_HREFS[DesktopOs.Linux]);
    expect(screen.getByText(WINDOWS_GAP_HEADLINE)).not.toBeNull();
    expect(screen.queryByText(LINUX_GAP_HEADLINE)).toBeNull();
  });

  it("never offers an installer that does not exist", () => {
    renderStepOnPlatform(DetectedPlatform.Unrecognized);

    expect(screen.getAllByRole("link", { name: INSTALL_NAME })).toHaveLength(2);
    expect(screen.queryByText(WINDOWS_INSTALLER_CLAIM)).toBeNull();
  });

  it("does not widen a platform it DID identify", () => {
    renderStepOnPlatform(DesktopOs.Mac);

    expect(screen.getAllByRole("link", { name: INSTALL_NAME })).toHaveLength(1);
    expect(screen.queryByText(WINDOWS_GAP_HEADLINE)).toBeNull();
    expect(screen.queryByText(LINUX_GAP_HEADLINE)).toBeNull();
  });
});

const SWITCH_NAME = "Switch to Desktop";

describe("GuidedOnboardingDownloadStep when a Desktop is reporting online", () => {
  const originalLocation = globalThis.location;

  beforeEach(() => {
    Object.defineProperty(globalThis, "location", {
      configurable: true,
      value: { href: "" },
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, "location", {
      configurable: true,
      value: originalLocation,
      writable: true,
    });
  });

  it("offers the handoff", () => {
    renderStep({ desktopAppRunning: true });

    expect(screen.getByRole("button", { name: SWITCH_NAME })).not.toBeNull();
  });

  it("withholds the handoff when nothing is reporting online", () => {
    renderStep({ desktopAppRunning: false });

    expect(screen.queryByRole("button", { name: SWITCH_NAME })).toBeNull();
  });

  it("keeps the installer beside it, because online is not proof", () => {
    renderStep({ desktopAppRunning: true });

    expect(screen.getByRole("button", { name: SWITCH_NAME })).not.toBeNull();
    expect(screen.getByRole("link", { name: INSTALL_NAME })).not.toBeNull();
  });

  it("is the one way forward on the arm that has no installer", () => {
    const { onContinue } = renderStepOnPlatform(DesktopOs.Windows, {
      desktopAppRunning: true,
    });

    expect(screen.getAllByRole("button")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: SWITCH_NAME }));
    expect(onContinue).toHaveBeenCalledOnce();
  });

  it("fires the shared deep-link URL and advances the run", () => {
    const { onContinue } = renderStep({ desktopAppRunning: true });

    fireEvent.click(screen.getByRole("button", { name: SWITCH_NAME }));

    expect(globalThis.location.href).toBe(DESKTOP_DEEP_LINK_URL);
    expect(onContinue).toHaveBeenCalledTimes(1);
  });
});

describe("GuidedOnboardingDownloadStep platform override and gap follow-up (ISS-12364)", () => {
  it("shows the override's platform over its own read", () => {
    renderStep({
      installerGapFollowUp: (os) => <p>{`follow-up:${os}`}</p>,
      platformOverride: DesktopOs.Windows,
    });

    expect(
      screen.getByText(describeDesktopInstallerGap(DesktopOs.Windows).headline)
    ).toBeTruthy();
    expect(screen.getByText(`follow-up:${DesktopOs.Windows}`)).toBeTruthy();
    expect(screen.queryByRole("link", { name: INSTALL_NAME })).toBeNull();
  });

  it("keeps its own read when the host supplies none", () => {
    renderStep({
      installerGapFollowUp: (os) => <p>{`follow-up:${os}`}</p>,
    });

    expect(screen.getByRole("link", { name: INSTALL_NAME })).toBeTruthy();
    expect(screen.queryByText(FOLLOW_UP_TEXT)).toBeNull();
  });

  it("never lets null stand for a platform: the step reads its own", () => {
    renderStep({
      installerGapFollowUp: (os) => <p>{`follow-up:${os}`}</p>,
      // @ts-expect-error -- `null` is not a platform override.
      platformOverride: null,
    });

    expect(screen.getByRole("link", { name: INSTALL_NAME })).toBeTruthy();
    expect(screen.queryByText(FOLLOW_UP_TEXT)).toBeNull();
  });

  it("threads both through the phase selector", () => {
    const installerGapFollowUp = () => null;
    const props = selectDownloadStepProps({
      annotations: {},
      brand: null,
      desktopAppDownloaded: false,
      downloadHrefs: DOWNLOAD_HREFS,
      installerGapFollowUp,
      onComplete: vi.fn(),
      platformOverride: DesktopOs.Windows,
    } as unknown as Parameters<typeof selectDownloadStepProps>[0]);

    expect(props.platformOverride).toBe(DesktopOs.Windows);
    expect(props.installerGapFollowUp).toBe(installerGapFollowUp);
  });
});
