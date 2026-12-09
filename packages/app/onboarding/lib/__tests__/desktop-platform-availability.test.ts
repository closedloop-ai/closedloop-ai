import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_DESKTOP_DOWNLOAD_HREFS,
  DESKTOP_INSTALLER_AVAILABILITY,
  DESKTOP_OS_LABEL,
  DESKTOP_OS_VALUES,
  DesktopInstallerAvailability,
  DesktopOs,
  DetectedPlatform,
  describeDesktopInstallerGap,
  desktopInstallerIsPublished,
  detectDesktopOs,
  isDesktopOs,
} from "../desktop-platform-availability";

const PLATFORMS_WITH_A_PUBLISHED_INSTALLER: readonly DesktopOs[] = [
  "linux",
  "mac",
];
const PLATFORMS_WITHOUT_ONE: readonly DesktopOs[] = ["windows"];

const MAC_AGENT =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15";

const originalNavigatorDescriptor = Object.getOwnPropertyDescriptor(
  globalThis,
  "navigator"
);

function stubNavigator(
  value: { platform?: string; userAgent?: string } | undefined
): void {
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value,
    writable: true,
  });
}

afterEach(() => {
  if (originalNavigatorDescriptor) {
    Object.defineProperty(globalThis, "navigator", originalNavigatorDescriptor);
    return;
  }
  Reflect.deleteProperty(globalThis, "navigator");
});

describe("which desktop installers exist", () => {
  it.each(PLATFORMS_WITH_A_PUBLISHED_INSTALLER)(
    "reports %s as published",
    (os) => {
      expect(DESKTOP_INSTALLER_AVAILABILITY[os]).toBe(
        DesktopInstallerAvailability.Published
      );
      expect(desktopInstallerIsPublished(os)).toBe(true);
    }
  );

  it.each(PLATFORMS_WITHOUT_ONE)("reports %s as not yet published", (os) => {
    expect(DESKTOP_INSTALLER_AVAILABILITY[os]).toBe(
      DesktopInstallerAvailability.NotYetPublished
    );
    expect(desktopInstallerIsPublished(os)).toBe(false);
  });

  it("covers every platform the surfaces can detect", () => {
    expect(
      [...PLATFORMS_WITH_A_PUBLISHED_INSTALLER, ...PLATFORMS_WITHOUT_ONE].sort()
    ).toEqual(Object.values(DesktopOs).sort());
  });
});

describe("what the surfaces say about a platform with no installer", () => {
  it("names the platform and the state, not just an absence", () => {
    const gap = describeDesktopInstallerGap(DesktopOs.Windows);

    expect(gap.headline).toBe("Not available for Windows yet");
    expect(gap.detail).toBe(
      "There is no Windows installer to download yet. Closedloop Desktop installs on Linux and macOS today."
    );
  });

  it("names each platform by its own label", () => {
    for (const os of DESKTOP_OS_VALUES) {
      expect(describeDesktopInstallerGap(os).headline).toBe(
        `Not available for ${DESKTOP_OS_LABEL[os]} yet`
      );
    }
  });

  it("reads the alternative back out of the availability map", () => {
    const publishedLabels = Object.values(DesktopOs)
      .filter(desktopInstallerIsPublished)
      .map((os) => DESKTOP_OS_LABEL[os]);

    expect(publishedLabels.length).toBeGreaterThan(0);
    for (const label of publishedLabels) {
      expect(describeDesktopInstallerGap(DesktopOs.Windows).detail).toContain(
        label
      );
    }
  });
});

describe("detecting the visitor's platform", () => {
  it("reads Windows from the user agent", () => {
    stubNavigator({ userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)" });

    expect(detectDesktopOs()).toBe(DesktopOs.Windows);
  });

  it("reads Linux from the user agent", () => {
    stubNavigator({ userAgent: "Mozilla/5.0 (X11; Linux x86_64)" });

    expect(detectDesktopOs()).toBe(DesktopOs.Linux);
  });

  it("does not read the darwin kernel name as Windows", () => {
    stubNavigator({ userAgent: "Mozilla/5.0 (darwin) jsdom/27.0.0" });

    expect(detectDesktopOs()).toBe(DesktopOs.Mac);
  });

  it("reads macOS from a real Safari agent", () => {
    stubNavigator({ platform: "MacIntel", userAgent: MAC_AGENT });

    expect(detectDesktopOs()).toBe(DesktopOs.Mac);
  });

  it("reports that it could not tell, rather than guessing macOS", () => {
    stubNavigator({ userAgent: "some future browser" });

    expect(detectDesktopOs()).toBe(DetectedPlatform.Unrecognized);
  });

  it("reports the same with no navigator at all", () => {
    stubNavigator(undefined);

    expect(detectDesktopOs()).toBe(DetectedPlatform.Unrecognized);
  });

  it("keeps Unrecognized out of the platforms an installer can exist for", () => {
    for (const os of DESKTOP_OS_VALUES) {
      expect(isDesktopOs(os)).toBe(true);
    }

    expect(isDesktopOs(DetectedPlatform.Unrecognized)).toBe(false);
  });

  it("keeps the default installer map in step with the availability record", () => {
    for (const os of DESKTOP_OS_VALUES) {
      const href = DEFAULT_DESKTOP_DOWNLOAD_HREFS[os];
      expect({ os, offersAnInstaller: href !== null }).toEqual({
        os,
        offersAnInstaller: desktopInstallerIsPublished(os),
      });
    }
  });

  it("points each published platform at the public mirror's own asset", () => {
    expect(DEFAULT_DESKTOP_DOWNLOAD_HREFS[DesktopOs.Mac]).toBe(
      "https://github.com/closedloop-ai/closedloop-ai/releases/download/desktop-latest/Closedloop-universal.dmg"
    );
    expect(DEFAULT_DESKTOP_DOWNLOAD_HREFS[DesktopOs.Linux]).toBe(
      "https://github.com/closedloop-ai/closedloop-ai/releases/download/desktop-latest/Closedloop-linux-x64.AppImage"
    );
  });
});
