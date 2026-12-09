import "server-only";

import { DesktopProvisioningPlatform } from "@repo/api/src/types/electron";

export const DESKTOP_MANAGED_POP_SUPPORTED_PLATFORM =
  DesktopProvisioningPlatform.Darwin;

export function isDesktopManagedPopPlatformSupported(
  platform: string | null | undefined
): platform is typeof DESKTOP_MANAGED_POP_SUPPORTED_PLATFORM {
  return platform === DESKTOP_MANAGED_POP_SUPPORTED_PLATFORM;
}
