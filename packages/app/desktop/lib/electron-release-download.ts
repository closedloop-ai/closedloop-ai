import { isAllowedDesktopReleaseDownloadUrl } from "@repo/api/src/types/desktop-release";
import type { ElectronReleaseInfo } from "@repo/api/src/types/electron";

export function sanitizeElectronReleaseInfo(
  release: ElectronReleaseInfo | null | undefined
): ElectronReleaseInfo | null {
  if (!release) {
    return null;
  }

  if (!isAllowedDesktopReleaseDownloadUrl(release.downloadUrl)) {
    return null;
  }

  return release;
}
