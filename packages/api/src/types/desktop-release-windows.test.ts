import { describe, expect, it } from "vitest";
import {
  DesktopPublicMirrorRepo,
  DesktopReleaseChannel,
  DesktopReleaseMetadataSchema,
  DesktopReleaseOwner,
  DesktopReleaseRepo,
  DesktopReleaseUpdaterMetadataAssetName,
  getDesktopReleaseDmgAssetName,
  getDesktopReleaseTag,
  getDesktopReleaseUpdaterZipAssetNameFromMetadata,
  getDesktopReleaseZipAssetName,
  isAllowedDesktopReleaseDownloadUrl,
} from "./desktop-release";
import {
  DesktopReleaseWindowsArch,
  DesktopReleaseWindowsAssetsSchema,
  DesktopReleaseWindowsAvailabilityStatus,
  DesktopReleaseWindowsBlockmapAssetSuffix,
  DesktopReleaseWindowsInstallerAssetSuffix,
  DesktopReleaseWindowsUnavailableReason,
  DesktopReleaseWindowsUpdaterMetadataAssetName,
  getDesktopReleaseWindowsBlockmapAssetName,
  getDesktopReleaseWindowsInstallerAssetName,
  getDesktopReleaseWindowsInstallerAssetUrl,
  getPublicDesktopReleaseWindowsDownloadUrl,
  isAllowedDesktopReleaseWindowsDownloadUrl,
  isDesktopReleaseWindowsInstallerAssetName,
  resolveDesktopReleaseWindowsAvailability,
} from "./desktop-release-windows";

const VERSION = "0.15.115";
const OTHER_VERSION = "0.15.116";
const RELEASE_TAG = getDesktopReleaseTag(VERSION);
const WINDOWS_INSTALLER_ASSET = "Closedloop-0.15.115-x64.exe";
const WINDOWS_BLOCKMAP_ASSET = "Closedloop-0.15.115-x64.exe.blockmap";
const WINDOWS_UPDATER_FEED = "latest.yml";
const WINDOWS_MIRROR_URL = `https://github.com/${DesktopReleaseOwner}/${DesktopPublicMirrorRepo}/releases/download/${RELEASE_TAG}/${WINDOWS_INSTALLER_ASSET}`;
const WINDOWS_RELEASE_ASSET_URL = `https://github.com/${DesktopReleaseOwner}/${DesktopReleaseRepo}/releases/download/${RELEASE_TAG}/${WINDOWS_INSTALLER_ASSET}`;
const DMG_ASSET = getDesktopReleaseDmgAssetName(VERSION);
const ZIP_ASSET = getDesktopReleaseZipAssetName(VERSION);
const DMG_DOWNLOAD_URL = `https://github.com/${DesktopReleaseOwner}/${DesktopPublicMirrorRepo}/releases/download/${RELEASE_TAG}/${DMG_ASSET}`;

type ReleaseAssets = Record<string, unknown>;

function macOnlyMetadata(assets: ReleaseAssets = {}): Record<string, unknown> {
  return {
    owner: DesktopReleaseOwner,
    repo: DesktopReleaseRepo,
    version: VERSION,
    tagName: RELEASE_TAG,
    channel: DesktopReleaseChannel,
    targetCommitish: "0123456789abcdef0123456789abcdef01234567",
    assets: {
      dmg: DMG_ASSET,
      zip: ZIP_ASSET,
      updaterMetadata: DesktopReleaseUpdaterMetadataAssetName,
      ...assets,
    },
    downloadUrl: DMG_DOWNLOAD_URL,
  };
}

const WINDOWS_ASSET_BLOCK = {
  windowsInstaller: WINDOWS_INSTALLER_ASSET,
  windowsUpdaterMetadata: WINDOWS_UPDATER_FEED,
  windowsDownloadUrl: WINDOWS_MIRROR_URL,
};

describe("Windows release asset names", () => {
  it("names the installer with the version and the x64 architecture", () => {
    expect(getDesktopReleaseWindowsInstallerAssetName(VERSION)).toBe(
      WINDOWS_INSTALLER_ASSET
    );
  });

  it("names the differential-update blockmap beside the installer", () => {
    expect(getDesktopReleaseWindowsBlockmapAssetName(VERSION)).toBe(
      WINDOWS_BLOCKMAP_ASSET
    );
  });

  it("pins the arch-derived asset suffixes", () => {
    expect(DesktopReleaseWindowsArch.X64).toBe("x64");
    expect(DesktopReleaseWindowsInstallerAssetSuffix).toBe("-x64.exe");
    expect(DesktopReleaseWindowsBlockmapAssetSuffix).toBe("-x64.exe.blockmap");
  });

  it("pins the electron-updater Windows feed basename", () => {
    expect(DesktopReleaseWindowsUpdaterMetadataAssetName).toBe("latest.yml");
  });

  it("builds both accepted installer download URLs for a version", () => {
    expect(getPublicDesktopReleaseWindowsDownloadUrl(VERSION)).toBe(
      WINDOWS_MIRROR_URL
    );
    expect(getDesktopReleaseWindowsInstallerAssetUrl(VERSION)).toBe(
      WINDOWS_RELEASE_ASSET_URL
    );
  });
});

describe("isDesktopReleaseWindowsInstallerAssetName", () => {
  it("allows the Windows installer basename", () => {
    expect(
      isDesktopReleaseWindowsInstallerAssetName(WINDOWS_INSTALLER_ASSET)
    ).toBe(true);
  });

  it.each([
    ["macOS DMG", DMG_ASSET],
    ["macOS updater ZIP", ZIP_ASSET],
    ["Windows updater feed", WINDOWS_UPDATER_FEED],
    ["blockmap", WINDOWS_BLOCKMAP_ASSET],
    ["path traversal", `../${WINDOWS_INSTALLER_ASSET}`],
    ["encoded separator", "Closedloop-%2F0.15.115-x64.exe"],
    ["encoded extension", "Closedloop-0.15.115-x64%2Eexe"],
    ["pre-rename casing", "ClosedLoop-0.15.115-x64.exe"],
    ["arm64", "Closedloop-0.15.115-arm64.exe"],
    ["non-semver version", "Closedloop-0.15-x64.exe"],
  ])("rejects a %s basename", (_label, assetName) => {
    expect(isDesktopReleaseWindowsInstallerAssetName(assetName)).toBe(false);
  });
});

describe("Windows installer download URL guard", () => {
  it.each([
    ["public mirror", WINDOWS_MIRROR_URL],
    ["private release repo", WINDOWS_RELEASE_ASSET_URL],
  ])("allows the %s installer URL", (_label, url) => {
    expect(isAllowedDesktopReleaseWindowsDownloadUrl(url)).toBe(true);
  });

  it.each([
    ["macOS DMG", DMG_DOWNLOAD_URL],
    [
      "installer whose name disagrees with the tag version",
      `https://github.com/${DesktopReleaseOwner}/${DesktopPublicMirrorRepo}/releases/download/${RELEASE_TAG}/Closedloop-${OTHER_VERSION}-x64.exe`,
    ],
    [
      "third-party host",
      `https://example.com/${DesktopReleaseOwner}/${DesktopPublicMirrorRepo}/releases/download/${RELEASE_TAG}/${WINDOWS_INSTALLER_ASSET}`,
    ],
    [
      "unrelated repo",
      `https://github.com/${DesktopReleaseOwner}/some-other-repo/releases/download/${RELEASE_TAG}/${WINDOWS_INSTALLER_ASSET}`,
    ],
    [
      "plaintext",
      `http://github.com/x/y/releases/download/z/${WINDOWS_INSTALLER_ASSET}`,
    ],
  ])("rejects a %s URL", (_label, url) => {
    expect(isAllowedDesktopReleaseWindowsDownloadUrl(url)).toBe(false);
  });
});

describe("direct-download versus managed-onboarding boundary", () => {
  it("refuses a Windows installer URL on the managed-onboarding guard", () => {
    expect(isAllowedDesktopReleaseWindowsDownloadUrl(WINDOWS_MIRROR_URL)).toBe(
      true
    );
    expect(isAllowedDesktopReleaseDownloadUrl(WINDOWS_MIRROR_URL)).toBe(false);
  });

  it("refuses a macOS DMG URL on the Windows direct-download guard", () => {
    expect(isAllowedDesktopReleaseDownloadUrl(DMG_DOWNLOAD_URL)).toBe(true);
    expect(isAllowedDesktopReleaseWindowsDownloadUrl(DMG_DOWNLOAD_URL)).toBe(
      false
    );
  });
});

describe("old clients ignore the additive Windows block", () => {
  it("parses release metadata carrying Windows assets", () => {
    const parsed = DesktopReleaseMetadataSchema.safeParse(
      macOnlyMetadata(WINDOWS_ASSET_BLOCK)
    );

    expect(parsed.success).toBe(true);
  });

  it("still resolves the macOS updater ZIP from Windows-bearing metadata", () => {
    expect(
      getDesktopReleaseUpdaterZipAssetNameFromMetadata(
        macOnlyMetadata(WINDOWS_ASSET_BLOCK)
      )
    ).toBe(ZIP_ASSET);
  });

  it("resolves the macOS updater ZIP identically once Windows is rolled back out", () => {
    expect(
      getDesktopReleaseUpdaterZipAssetNameFromMetadata(macOnlyMetadata())
    ).toBe(ZIP_ASSET);
  });
});

describe("resolveDesktopReleaseWindowsAvailability", () => {
  it("offers the mirrored installer when the release publishes Windows assets", () => {
    const result = resolveDesktopReleaseWindowsAvailability(
      macOnlyMetadata(WINDOWS_ASSET_BLOCK)
    );

    expect(result).toEqual({
      status: DesktopReleaseWindowsAvailabilityStatus.Available,
      version: VERSION,
      installerAssetName: WINDOWS_INSTALLER_ASSET,
      updaterMetadataAssetName: WINDOWS_UPDATER_FEED,
      downloadUrl: WINDOWS_MIRROR_URL,
    });
  });

  it("accepts the private-release fallback URL the job writes when the mirror fails", () => {
    const result = resolveDesktopReleaseWindowsAvailability(
      macOnlyMetadata({
        ...WINDOWS_ASSET_BLOCK,
        windowsDownloadUrl: WINDOWS_RELEASE_ASSET_URL,
      })
    );

    expect(result).toEqual({
      status: DesktopReleaseWindowsAvailabilityStatus.Available,
      version: VERSION,
      installerAssetName: WINDOWS_INSTALLER_ASSET,
      updaterMetadataAssetName: WINDOWS_UPDATER_FEED,
      downloadUrl: WINDOWS_RELEASE_ASSET_URL,
    });
  });

  it.each([
    ["a macOS DMG name", macOnlyMetadata({ ...WINDOWS_ASSET_BLOCK, dmg: "" })],
    [
      "the macOS updater feed name",
      macOnlyMetadata({
        ...WINDOWS_ASSET_BLOCK,
        updaterMetadata: WINDOWS_UPDATER_FEED,
      }),
    ],
    [
      "the top-level macOS download URL",
      { ...macOnlyMetadata(WINDOWS_ASSET_BLOCK), downloadUrl: "" },
    ],
  ])(
    "still offers the Windows installer when the release breaks %s",
    (_label, metadata) => {
      expect(resolveDesktopReleaseWindowsAvailability(metadata)).toEqual({
        status: DesktopReleaseWindowsAvailabilityStatus.Available,
        version: VERSION,
        installerAssetName: WINDOWS_INSTALLER_ASSET,
        updaterMetadataAssetName: WINDOWS_UPDATER_FEED,
        downloadUrl: WINDOWS_MIRROR_URL,
      });
    }
  );

  it("reports a pre-Windows or rolled-back release as not published", () => {
    expect(resolveDesktopReleaseWindowsAvailability(macOnlyMetadata())).toEqual(
      {
        status: DesktopReleaseWindowsAvailabilityStatus.Unavailable,
        reason: DesktopReleaseWindowsUnavailableReason.NotPublished,
      }
    );
  });

  it.each([
    [
      "a partially written block",
      { windowsInstaller: WINDOWS_INSTALLER_ASSET },
    ],
    [
      "an unrecognized updater feed name",
      { ...WINDOWS_ASSET_BLOCK, windowsUpdaterMetadata: "latest-win.yml" },
    ],
    [
      "an installer named for another version",
      {
        ...WINDOWS_ASSET_BLOCK,
        windowsInstaller: `Closedloop-${OTHER_VERSION}-x64.exe`,
      },
    ],
    [
      "a download URL for another version",
      {
        ...WINDOWS_ASSET_BLOCK,
        windowsDownloadUrl: `https://github.com/${DesktopReleaseOwner}/${DesktopPublicMirrorRepo}/releases/download/${getDesktopReleaseTag(OTHER_VERSION)}/Closedloop-${OTHER_VERSION}-x64.exe`,
      },
    ],
    [
      "a download URL on an unrelated host",
      {
        ...WINDOWS_ASSET_BLOCK,
        windowsDownloadUrl: `https://cdn.example.com/${WINDOWS_INSTALLER_ASSET}`,
      },
    ],
  ])("reports %s as malformed", (_label, assets) => {
    expect(
      resolveDesktopReleaseWindowsAvailability(macOnlyMetadata(assets))
    ).toEqual({
      status: DesktopReleaseWindowsAvailabilityStatus.Unavailable,
      reason: DesktopReleaseWindowsUnavailableReason.Malformed,
    });
  });

  it.each([
    ["one key", { windowsInstaller: null }],
    [
      "every key",
      {
        windowsInstaller: null,
        windowsUpdaterMetadata: null,
        windowsDownloadUrl: null,
      },
    ],
  ])(
    "reports an explicit null on %s as malformed, not unpublished",
    (_label, assets) => {
      expect(
        resolveDesktopReleaseWindowsAvailability(macOnlyMetadata(assets))
      ).toEqual({
        status: DesktopReleaseWindowsAvailabilityStatus.Unavailable,
        reason: DesktopReleaseWindowsUnavailableReason.Malformed,
      });
    }
  );

  it.each([
    ["an empty object", {}],
    ["null", null],
    ["a string", "desktop-release.json"],
    ["a release with no version", { assets: { ...WINDOWS_ASSET_BLOCK } }],
    [
      "a release whose version is not a supported release version",
      { ...macOnlyMetadata(WINDOWS_ASSET_BLOCK), version: "0.15" },
    ],
  ])("reports %s metadata as malformed", (_label, metadata) => {
    expect(resolveDesktopReleaseWindowsAvailability(metadata)).toEqual({
      status: DesktopReleaseWindowsAvailabilityStatus.Unavailable,
      reason: DesktopReleaseWindowsUnavailableReason.Malformed,
    });
  });

  it.each([
    ["not published", macOnlyMetadata()],
    ["malformed", macOnlyMetadata({ windowsInstaller: "anything.exe" })],
  ])("carries no download URL on the %s arm", (_label, metadata) => {
    expect(
      resolveDesktopReleaseWindowsAvailability(metadata)
    ).not.toHaveProperty("downloadUrl");
  });
});

describe("DesktopReleaseWindowsAssetsSchema", () => {
  it("accepts the block the release job writes", () => {
    expect(
      DesktopReleaseWindowsAssetsSchema.safeParse(WINDOWS_ASSET_BLOCK).success
    ).toBe(true);
  });

  it("rejects a block whose feed is not the electron-updater Windows name", () => {
    expect(
      DesktopReleaseWindowsAssetsSchema.safeParse({
        ...WINDOWS_ASSET_BLOCK,
        windowsUpdaterMetadata: "latest-mac.yml",
      }).success
    ).toBe(false);
  });
});
