import type { DesktopProvisioningCapability } from "@repo/api/src/types/electron";
import { withAnyAuth } from "@/lib/auth/with-any-auth";
import {
  DESKTOP_MANAGED_POP_SUPPORTED_PLATFORM,
  isDesktopManagedPopPlatformSupported,
} from "@/lib/desktop-managed-pop-provisioning";
import { successResponse } from "@/lib/route-utils";

export const GET = withAnyAuth<
  DesktopProvisioningCapability,
  "/desktop/provisioning-capability"
>((_auth, request) => {
  const platform = request.nextUrl.searchParams.get("platform");
  const platformSupported = isDesktopManagedPopPlatformSupported(platform);

  return Promise.resolve(
    successResponse({
      automatedManagedProvisioningEnabled: false,
      supportedPlatform: platformSupported
        ? DESKTOP_MANAGED_POP_SUPPORTED_PLATFORM
        : null,
      ...(platformSupported
        ? {}
        : { unsupportedReason: "unsupported_platform" }),
    })
  );
});
