import type { BrowserSessionActivity } from "@repo/api/src/types/browser-session";

export const BROWSER_SESSION_UNKNOWN_BROWSER_LABEL = "Unknown browser";
export const BROWSER_SESSION_UNKNOWN_DEVICE_LABEL = "Unknown device";
export const BROWSER_SESSION_UNKNOWN_LOCATION_LABEL = "Unknown location";
export const BROWSER_SESSION_MOBILE_DEVICE_LABEL = "Mobile device";

const MAJOR_VERSION_PATTERN = /^(\d+)(?:\.|$)/;

const DEVICE_PLATFORM_LABELS = new Map<string, string>([
  ["Macintosh", "Mac"],
  ["Windows", "Windows"],
  ["X11", "Linux"],
  ["Linux", "Linux"],
  ["CrOS", "Chromebook"],
  ["iPhone", "iPhone"],
  ["iPad", "iPad"],
  ["Android", "Android"],
]);

export type BrowserSessionDisplay = {
  browserLabel: string;
  deviceLabel: string;
  locationLabel: string;
};

export function formatBrowserVersionMajor(
  browserVersion: string | undefined
): string | null {
  const match = MAJOR_VERSION_PATTERN.exec(trimmedOrEmpty(browserVersion));
  return match ? match[1] : null;
}

export function formatBrowserLabel(
  activity: BrowserSessionActivity | null
): string {
  const name = trimmedOrEmpty(activity?.browserName);
  if (!name) {
    return BROWSER_SESSION_UNKNOWN_BROWSER_LABEL;
  }
  const major = formatBrowserVersionMajor(activity?.browserVersion);
  return major ? `${name} ${major}` : name;
}

export function formatDeviceLabel(
  activity: BrowserSessionActivity | null
): string {
  const platform = trimmedOrEmpty(activity?.deviceType);
  if (platform) {
    return DEVICE_PLATFORM_LABELS.get(platform) ?? platform;
  }
  return activity?.isMobile === true
    ? BROWSER_SESSION_MOBILE_DEVICE_LABEL
    : BROWSER_SESSION_UNKNOWN_DEVICE_LABEL;
}

export function formatLocationLabel(
  activity: BrowserSessionActivity | null
): string {
  const city = trimmedOrEmpty(activity?.city);
  const country = trimmedOrEmpty(activity?.country);
  if (city && country) {
    return `${city}, ${country}`;
  }
  return city || country || BROWSER_SESSION_UNKNOWN_LOCATION_LABEL;
}

export function describeBrowserSession(
  activity: BrowserSessionActivity | null
): BrowserSessionDisplay {
  return {
    browserLabel: formatBrowserLabel(activity),
    deviceLabel: formatDeviceLabel(activity),
    locationLabel: formatLocationLabel(activity),
  };
}

export const BrowserSessionPageCompleteness = {
  Complete: "complete",
  Truncated: "truncated",
  Unknown: "unknown",
} as const;

export type BrowserSessionPageCompleteness =
  (typeof BrowserSessionPageCompleteness)[keyof typeof BrowserSessionPageCompleteness];

export type BrowserSessionPageCoverage = {
  shownCount: number;
  totalCount: number | null;
  completeness: BrowserSessionPageCompleteness;
};

export function describeBrowserSessionPage(page: {
  sessions: readonly unknown[];
  totalCount: number;
}): BrowserSessionPageCoverage {
  const shownCount = page.sessions.length;
  const reconciles =
    Number.isSafeInteger(page.totalCount) && page.totalCount >= shownCount;
  if (!reconciles) {
    return {
      shownCount,
      totalCount: null,
      completeness: BrowserSessionPageCompleteness.Unknown,
    };
  }
  return {
    shownCount,
    totalCount: page.totalCount,
    completeness:
      page.totalCount > shownCount
        ? BrowserSessionPageCompleteness.Truncated
        : BrowserSessionPageCompleteness.Complete,
  };
}

function trimmedOrEmpty(value: string | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}
