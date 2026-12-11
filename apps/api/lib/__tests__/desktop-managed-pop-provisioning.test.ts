import { DesktopProvisioningPlatform } from "@repo/api/src/types/electron";
import { describe, expect, it } from "vitest";
import { isDesktopManagedPopPlatformSupported } from "../desktop-managed-pop-provisioning";

describe("isDesktopManagedPopPlatformSupported", () => {
  it("supports macOS only", () => {
    expect(
      isDesktopManagedPopPlatformSupported(DesktopProvisioningPlatform.Darwin)
    ).toBe(true);
    expect(
      isDesktopManagedPopPlatformSupported(DesktopProvisioningPlatform.Linux)
    ).toBe(false);
    expect(
      isDesktopManagedPopPlatformSupported(DesktopProvisioningPlatform.Win32)
    ).toBe(false);
    expect(isDesktopManagedPopPlatformSupported(null)).toBe(false);
  });
});
