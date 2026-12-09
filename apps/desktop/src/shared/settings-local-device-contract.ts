import type { SettingsLocalDeviceSnapshot } from "@repo/api/src/types/settings-host-capabilities";
import { z } from "zod";

export const SETTINGS_LOCAL_DEVICE_CHANNEL =
  "desktop:get-settings-local-device";

const settingsLocalDeviceSnapshotShape = {
  machineName: z.string().min(1),
  platform: z.string().min(1),
  appVersion: z.string().min(1),
  gatewayPort: z.number().int().min(1).max(65_535),
  gatewayReachable: z.boolean(),
  computeTargetId: z.string().min(1).nullish(),
} satisfies Record<keyof SettingsLocalDeviceSnapshot, z.ZodTypeAny>;

export const settingsLocalDeviceSnapshotSchema = z.object(
  settingsLocalDeviceSnapshotShape
);

export function parseSettingsLocalDeviceSnapshot(
  value: unknown
): SettingsLocalDeviceSnapshot | null {
  const parsed = settingsLocalDeviceSnapshotSchema.safeParse(value);
  if (!parsed.success) {
    return null;
  }
  const { computeTargetId, ...rest } = parsed.data;
  return {
    ...rest,
    ...(computeTargetId ? { computeTargetId } : {}),
  };
}
