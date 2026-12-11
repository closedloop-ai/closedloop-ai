import { SettingsLocalDeviceStatus } from "@repo/api/src/types/settings-host-capabilities";
import type { SettingsLocalDeviceState } from "../../../../shared/settings-host/use-settings-local-device";

/**
 * Which registered Desktop row, if any, is the machine the user is looking at
 * (PLN-1915 Step 3).
 *
 * A live or verified retained `computeTargetId` takes precedence. When the
 * host has no ID, `machineName` remains the fallback for the viewer's devices.
 *
 * A projection that is not `Ready` correlates with NOTHING. A pending or
 * unavailable host read is not evidence that a row is or is not this machine,
 * and marking one anyway would put "This device" on a guess.
 */
export function isLocalComputeTarget(
  target: Readonly<{ id: string; machineName: string }>,
  localDevice: SettingsLocalDeviceState
): boolean {
  if (
    localDevice.status !== "settled" ||
    localDevice.projection.status !== SettingsLocalDeviceStatus.Ready
  ) {
    return false;
  }
  const { computeTargetId, machineName } = localDevice.projection.snapshot;
  if (computeTargetId !== undefined) {
    return computeTargetId === target.id;
  }
  return machineName === target.machineName;
}
