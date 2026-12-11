import { isSupportedDesktopReleaseVersion } from "@repo/api/src/types/desktop-release";

export const UNRESOLVED_DESKTOP_SERVICE_VERSION = "0.0.0-unknown";

export type IsUsableDesktopServiceVersionOptions = {
  electronVersion?: string;
};

export function isUsableDesktopServiceVersion(
  version: string,
  { electronVersion }: IsUsableDesktopServiceVersionOptions = {}
): boolean {
  if (!isSupportedDesktopReleaseVersion(version)) {
    return false;
  }
  if (electronVersion && version === electronVersion) {
    return false;
  }
  return true;
}

export type ResolveDesktopServiceVersionInput = {
  buildVersion: string;
  runtimeVersion: string;
  electronVersion?: string;
  logWarning?: (message: string) => void;
};

export function resolveDesktopServiceVersion({
  buildVersion,
  runtimeVersion,
  electronVersion,
  logWarning,
}: ResolveDesktopServiceVersionInput): string {
  for (const candidate of [buildVersion, runtimeVersion]) {
    if (isUsableDesktopServiceVersion(candidate, { electronVersion })) {
      return candidate;
    }
  }
  logWarning?.(
    `Unresolved desktop service.version (build="${buildVersion}", runtime="${runtimeVersion}"); ` +
      `emitting "${UNRESOLVED_DESKTOP_SERVICE_VERSION}".`
  );
  return UNRESOLVED_DESKTOP_SERVICE_VERSION;
}
