import { z } from "zod";
import {
  buildDesktopReleaseAssetDownloadUrl,
  DesktopPublicMirrorRepo,
  DesktopReleaseMetadataSchema,
  DesktopReleaseRepo,
  isSafeDesktopReleaseAssetBasename,
  parseDesktopReleaseDownloadUrl,
} from "./desktop-release.ts";

export const DesktopReleaseWindowsArch = {
  X64: "x64",
} as const;
export type DesktopReleaseWindowsArch =
  (typeof DesktopReleaseWindowsArch)[keyof typeof DesktopReleaseWindowsArch];

export const DesktopReleaseWindowsInstallerAssetSuffix =
  `-${DesktopReleaseWindowsArch.X64}.exe` as const;

export const DesktopReleaseWindowsBlockmapAssetSuffix =
  `${DesktopReleaseWindowsInstallerAssetSuffix}.blockmap` as const;

export const DesktopReleaseWindowsUpdaterMetadataAssetName =
  "latest.yml" as const;

const DesktopReleaseWindowsInstallerAssetNameRegex =
  /^Closedloop-(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)-x64\.exe$/;

export const DesktopReleaseWindowsAvailabilityStatus = {
  Available: "available",
  Unavailable: "unavailable",
} as const;
export type DesktopReleaseWindowsAvailabilityStatus =
  (typeof DesktopReleaseWindowsAvailabilityStatus)[keyof typeof DesktopReleaseWindowsAvailabilityStatus];

export const DesktopReleaseWindowsUnavailableReason = {
  NotPublished: "not_published",
  Malformed: "malformed",
} as const;
export type DesktopReleaseWindowsUnavailableReason =
  (typeof DesktopReleaseWindowsUnavailableReason)[keyof typeof DesktopReleaseWindowsUnavailableReason];

export const DesktopReleaseWindowsAssetsSchema = z.object({
  windowsInstaller: z.string().min(1),
  windowsUpdaterMetadata: z.literal(
    DesktopReleaseWindowsUpdaterMetadataAssetName
  ),
  windowsDownloadUrl: z.string().min(1),
});

export type DesktopReleaseWindowsAssets = z.infer<
  typeof DesktopReleaseWindowsAssetsSchema
>;

const DesktopReleaseWindowsAssetKeyPresence: Record<
  keyof DesktopReleaseWindowsAssets,
  true
> = {
  windowsInstaller: true,
  windowsUpdaterMetadata: true,
  windowsDownloadUrl: true,
};
const DesktopReleaseWindowsAssetKeys = Object.keys(
  DesktopReleaseWindowsAssetKeyPresence
);

const DesktopReleaseWindowsProbeSchema = z.object({
  version: DesktopReleaseMetadataSchema.shape.version,
  assets: z.record(z.string(), z.unknown()),
});

export type DesktopReleaseWindowsAvailability =
  | {
      status: typeof DesktopReleaseWindowsAvailabilityStatus.Available;
      version: string;
      installerAssetName: string;
      updaterMetadataAssetName: typeof DesktopReleaseWindowsUpdaterMetadataAssetName;
      downloadUrl: string;
    }
  | {
      status: typeof DesktopReleaseWindowsAvailabilityStatus.Unavailable;
      reason: DesktopReleaseWindowsUnavailableReason;
    };

export function getDesktopReleaseWindowsInstallerAssetName(
  version: string
): string {
  return `Closedloop-${version}${DesktopReleaseWindowsInstallerAssetSuffix}`;
}

export function getDesktopReleaseWindowsBlockmapAssetName(
  version: string
): string {
  return `Closedloop-${version}${DesktopReleaseWindowsBlockmapAssetSuffix}`;
}

export function getDesktopReleaseWindowsInstallerAssetUrl(
  version: string
): string {
  return buildDesktopReleaseAssetDownloadUrl(
    DesktopReleaseRepo,
    version,
    getDesktopReleaseWindowsInstallerAssetName(version)
  );
}

export function getPublicDesktopReleaseWindowsDownloadUrl(
  version: string
): string {
  return buildDesktopReleaseAssetDownloadUrl(
    DesktopPublicMirrorRepo,
    version,
    getDesktopReleaseWindowsInstallerAssetName(version)
  );
}

export function isDesktopReleaseWindowsInstallerAssetName(
  assetName: string
): boolean {
  return (
    isSafeDesktopReleaseAssetBasename(assetName) &&
    DesktopReleaseWindowsInstallerAssetNameRegex.test(assetName)
  );
}

export function isAllowedDesktopReleaseWindowsDownloadUrl(
  candidateUrl: string
): boolean {
  const parts = parseDesktopReleaseDownloadUrl(candidateUrl);
  if (parts === null) {
    return false;
  }

  return (
    parts.assetName ===
    getDesktopReleaseWindowsInstallerAssetName(parts.version)
  );
}

export function resolveDesktopReleaseWindowsAvailability(
  metadata: unknown
): DesktopReleaseWindowsAvailability {
  const probe = DesktopReleaseWindowsProbeSchema.safeParse(metadata);
  if (!probe.success) {
    return unavailableWindowsRelease(
      DesktopReleaseWindowsUnavailableReason.Malformed
    );
  }

  const rawAssets = probe.data.assets;
  const claimsWindows = DesktopReleaseWindowsAssetKeys.some(
    (key) => rawAssets[key] !== undefined
  );
  if (!claimsWindows) {
    return unavailableWindowsRelease(
      DesktopReleaseWindowsUnavailableReason.NotPublished
    );
  }

  const windowsAssets = DesktopReleaseWindowsAssetsSchema.safeParse(rawAssets);
  if (!windowsAssets.success) {
    return unavailableWindowsRelease(
      DesktopReleaseWindowsUnavailableReason.Malformed
    );
  }

  const { version } = probe.data;
  const installerAssetName =
    getDesktopReleaseWindowsInstallerAssetName(version);
  const acceptedDownloadUrls = [
    getPublicDesktopReleaseWindowsDownloadUrl(version),
    getDesktopReleaseWindowsInstallerAssetUrl(version),
  ];
  if (
    windowsAssets.data.windowsInstaller !== installerAssetName ||
    !acceptedDownloadUrls.includes(windowsAssets.data.windowsDownloadUrl)
  ) {
    return unavailableWindowsRelease(
      DesktopReleaseWindowsUnavailableReason.Malformed
    );
  }

  return {
    status: DesktopReleaseWindowsAvailabilityStatus.Available,
    version,
    installerAssetName,
    updaterMetadataAssetName: DesktopReleaseWindowsUpdaterMetadataAssetName,
    downloadUrl: windowsAssets.data.windowsDownloadUrl,
  };
}

function unavailableWindowsRelease(
  reason: DesktopReleaseWindowsUnavailableReason
): DesktopReleaseWindowsAvailability {
  return {
    status: DesktopReleaseWindowsAvailabilityStatus.Unavailable,
    reason,
  };
}
