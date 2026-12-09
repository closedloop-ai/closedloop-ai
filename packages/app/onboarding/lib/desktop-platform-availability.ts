import {
  DESKTOP_LATEST_DMG_URL,
  DESKTOP_LATEST_LINUX_APPIMAGE_URL,
} from "@repo/api/src/types/desktop-download";

export const DesktopOs = {
  Linux: "linux",
  Mac: "mac",
  Windows: "windows",
} as const;

export type DesktopOs = (typeof DesktopOs)[keyof typeof DesktopOs];

export type DesktopDownloadHrefs = Readonly<Record<DesktopOs, string | null>>;

export const DesktopInstallerAvailability = {
  Published: "published",
  NotYetPublished: "not_yet_published",
} as const;

export type DesktopInstallerAvailability =
  (typeof DesktopInstallerAvailability)[keyof typeof DesktopInstallerAvailability];

export const DESKTOP_INSTALLER_AVAILABILITY: Readonly<
  Record<DesktopOs, DesktopInstallerAvailability>
> = {
  [DesktopOs.Linux]: DesktopInstallerAvailability.Published,
  [DesktopOs.Mac]: DesktopInstallerAvailability.Published,
  [DesktopOs.Windows]: DesktopInstallerAvailability.NotYetPublished,
};

export const DetectedPlatform = {
  ...DesktopOs,
  Unrecognized: "unrecognized",
} as const;

export type DetectedPlatform =
  (typeof DetectedPlatform)[keyof typeof DetectedPlatform];

export const DESKTOP_OS_LABEL: Readonly<Record<DesktopOs, string>> = {
  [DesktopOs.Linux]: "Linux",
  [DesktopOs.Mac]: "macOS",
  [DesktopOs.Windows]: "Windows",
};

const DESKTOP_INSTALLER_AVAILABILITY_RESOLVES: Readonly<
  Record<DesktopInstallerAvailability, boolean>
> = {
  [DesktopInstallerAvailability.NotYetPublished]: false,
  [DesktopInstallerAvailability.Published]: true,
};

export const DESKTOP_OS_VALUES: readonly DesktopOs[] = Object.values(DesktopOs);

export function isDesktopOs(platform: DetectedPlatform): platform is DesktopOs {
  return Object.hasOwn(DESKTOP_INSTALLER_AVAILABILITY, platform);
}

export function desktopInstallerIsPublished(os: DesktopOs): boolean {
  return DESKTOP_INSTALLER_AVAILABILITY_RESOLVES[
    DESKTOP_INSTALLER_AVAILABILITY[os]
  ];
}

export function describeDesktopInstallerGap(os: DesktopOs): {
  readonly headline: string;
  readonly detail: string;
} {
  const label = DESKTOP_OS_LABEL[os];
  const publishedLabels = DESKTOP_OS_VALUES.filter(
    desktopInstallerIsPublished
  ).map((published) => DESKTOP_OS_LABEL[published]);
  const alternative =
    publishedLabels.length > 0
      ? ` Closedloop Desktop installs on ${publishedLabels.join(" and ")} today.`
      : "";

  return {
    headline: `Not available for ${label} yet`,
    detail: `There is no ${label} installer to download yet.${alternative}`,
  };
}

export function detectDesktopOs(): DetectedPlatform {
  if (typeof navigator === "undefined") {
    return DetectedPlatform.Unrecognized;
  }

  const browserNavigator = navigator as Navigator & {
    userAgentData?: { platform?: string };
  };
  const platform = (
    browserNavigator.userAgentData?.platform ||
    browserNavigator.platform ||
    browserNavigator.userAgent
  ).toLowerCase();

  if (platform.includes("mac") || platform.includes("darwin")) {
    return DesktopOs.Mac;
  }
  if (platform.includes("win")) {
    return DesktopOs.Windows;
  }
  if (platform.includes("linux")) {
    return DesktopOs.Linux;
  }
  return DetectedPlatform.Unrecognized;
}

export const DEFAULT_DESKTOP_DOWNLOAD_HREFS = {
  [DesktopOs.Linux]: DESKTOP_LATEST_LINUX_APPIMAGE_URL,
  [DesktopOs.Mac]: DESKTOP_LATEST_DMG_URL,
  [DesktopOs.Windows]: null,
} satisfies DesktopDownloadHrefs;
