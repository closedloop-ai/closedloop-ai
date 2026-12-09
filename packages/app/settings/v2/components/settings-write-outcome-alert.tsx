"use client";

import {
  Alert,
  AlertDescription,
} from "@repo/design-system/components/ui/alert";
import { SettingsPanelDataState } from "../lib/settings-panel-data-state";

export function SettingsWriteOutcomeAlert({
  state,
  forbiddenMessage = SETTINGS_WRITE_FORBIDDEN_MESSAGE,
}: Readonly<{
  state: SettingsPanelDataState | null;
  forbiddenMessage?: string;
}>) {
  if (state === null) {
    return null;
  }
  const message =
    state === SettingsPanelDataState.Forbidden
      ? forbiddenMessage
      : SETTINGS_WRITE_OUTCOME_MESSAGE[state];
  if (message === null) {
    return null;
  }
  return (
    <Alert variant="error">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  );
}

const SETTINGS_WRITE_FORBIDDEN_MESSAGE =
  "You aren't allowed to make that change. Nothing was changed.";

export const SETTINGS_WRITE_UNAVAILABLE_MESSAGE =
  "We couldn't reach the service, so nothing was changed and nothing about your access was decided. Try again shortly.";

const SETTINGS_WRITE_OUTCOME_MESSAGE: Record<
  SettingsPanelDataState,
  string | null
> = {
  [SettingsPanelDataState.Forbidden]: SETTINGS_WRITE_FORBIDDEN_MESSAGE,
  [SettingsPanelDataState.Unavailable]: SETTINGS_WRITE_UNAVAILABLE_MESSAGE,
  [SettingsPanelDataState.Failed]:
    "That change didn't go through. Nothing was changed — try again.",
  [SettingsPanelDataState.Loading]: null,
  [SettingsPanelDataState.Ready]: null,
  [SettingsPanelDataState.Empty]: null,
};
