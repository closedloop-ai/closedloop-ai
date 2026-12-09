"use client";

import { useCallback } from "react";
import { useLocalStorageState } from "../../hooks/use-local-storage-state";
import { booleanRecordOrFallback } from "../../lib/local-storage-validators";
import {
  applyDevToolsSetting,
  type DevToolsSetting,
  type DevToolsSettings,
} from "../lib/dev-tools-settings";

export type DevToolsSettingsState = {
  settings: DevToolsSettings;
  setSetting: (
    controlId: string,
    setting: DevToolsSetting,
    defaultValue: boolean | undefined
  ) => void;
  resetAll: () => void;
};

export function useDevToolsSettings(storageKey: string): DevToolsSettingsState {
  const [settings, setSettings] = useLocalStorageState<DevToolsSettings>(
    storageKey,
    NO_SETTINGS,
    booleanRecordOrFallback
  );

  const setSetting = useCallback(
    (
      controlId: string,
      setting: DevToolsSetting,
      defaultValue: boolean | undefined
    ) =>
      setSettings((current) =>
        applyDevToolsSetting(current, controlId, setting, defaultValue)
      ),
    [setSettings]
  );

  const resetAll = useCallback(() => setSettings(NO_SETTINGS), [setSettings]);

  return { settings, setSetting, resetAll };
}

const NO_SETTINGS: DevToolsSettings = Object.freeze({});
