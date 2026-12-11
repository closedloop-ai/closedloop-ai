"use client";

import {
  type SettingsLocalDeviceProjection,
  SettingsLocalDeviceReason,
  SettingsLocalDeviceStatus,
} from "@repo/api/src/types/settings-host-capabilities";
import { useEffect, useMemo, useState } from "react";
import { useOptionalAuthSnapshot } from "../auth/use-auth-snapshot";
import { useSettingsHostAdapter } from "./provider";
import {
  createSettingsHostCapabilityReader,
  SettingsHostReadOutcome,
} from "./settings-host-capability-reader";

export type SettingsLocalDeviceState =
  | { status: "pending" }
  | { status: "settled"; projection: SettingsLocalDeviceProjection };

const PENDING: SettingsLocalDeviceState = { status: "pending" };

export function useSettingsLocalDevice(): SettingsLocalDeviceState {
  const adapter = useSettingsHostAdapter();
  const { userId, orgId } = useOptionalAuthSnapshot();
  const reader = useMemo(
    () => createSettingsHostCapabilityReader(adapter),
    [adapter]
  );
  const [state, setState] = useState<SettingsLocalDeviceState>(PENDING);

  useEffect(() => () => reader.dispose(), [reader]);

  useEffect(() => {
    setState(PENDING);
    const refresh = async () => {
      const result = await reader.read({ organizationId: orgId, userId });
      if (result.outcome !== SettingsHostReadOutcome.Applied) {
        return false;
      }
      const projection = result.capabilities.localDevice;
      setState({ projection, status: "settled" });
      return !(
        projection.status === SettingsLocalDeviceStatus.Error &&
        projection.reason === SettingsLocalDeviceReason.ReadFailed
      );
    };
    refresh();
    return adapter.subscribeLocalDevice?.(refresh);
  }, [adapter, reader, userId, orgId]);

  return state;
}
