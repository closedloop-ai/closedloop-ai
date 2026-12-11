"use client";

import type { SettingsDomainId } from "@repo/api/src/types/settings-domain";
import { useCallback } from "react";
import { SettingsPanelDataState } from "../lib/settings-panel-data-state";
import {
  useSettingsDomainAccess,
  useSettingsViewModel,
} from "./use-settings-view-model";

export function useSettingsAdminGate(
  domain: SettingsDomainId
): SettingsAdminGate {
  const access = useSettingsDomainAccess(domain);
  const { refetch } = useSettingsViewModel();
  const onRetry = useCallback(() => {
    refetch().catch(() => undefined);
  }, [refetch]);

  if (access.status === "pending") {
    return {
      accessState: SettingsPanelDataState.Loading,
      isAdmin: false,
      onRetry,
    };
  }
  if (access.status === "error") {
    return {
      accessState: SettingsPanelDataState.Failed,
      isAdmin: false,
      onRetry,
    };
  }
  return {
    accessState: SettingsPanelDataState.Ready,
    isAdmin: access.grants.admin,
    onRetry,
  };
}

export type SettingsAdminGate = {
  accessState: SettingsPanelDataState;
  isAdmin: boolean;
  onRetry: () => void;
};
