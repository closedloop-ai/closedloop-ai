import {
  isDesktopReleaseUpdaterZipAssetName,
  isSafeDesktopReleaseAssetBasename,
} from "./desktop-release.ts";

const DesktopReleaseUpdaterBlockmapSuffix = ".blockmap";

export function getDesktopReleaseUpdaterZipAssetNameForAsset(
  assetName: string
): string | null {
  if (isDesktopReleaseUpdaterZipAssetName(assetName)) {
    return assetName;
  }
  if (!isDesktopReleaseUpdaterBlockmapAssetName(assetName)) {
    return null;
  }
  return assetName.slice(0, -DesktopReleaseUpdaterBlockmapSuffix.length);
}

export function isDesktopReleaseUpdaterBlockmapAssetName(
  assetName: string
): boolean {
  return (
    isSafeDesktopReleaseAssetBasename(assetName) &&
    assetName.endsWith(DesktopReleaseUpdaterBlockmapSuffix) &&
    isDesktopReleaseUpdaterZipAssetName(
      assetName.slice(0, -DesktopReleaseUpdaterBlockmapSuffix.length)
    )
  );
}
