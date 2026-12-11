"use client";

import {
  Alert,
  AlertDescription,
} from "@repo/design-system/components/ui/alert";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@repo/design-system/components/ui/card";
import { useState } from "react";
import { SessionFrustrationToggleCard } from "../../components/session-frustration-card";
import {
  useFrustrationSetting,
  useSetFrustrationSetting,
} from "../../hooks/use-frustration-setting";
import { SettingsPanelDataStateView } from "../components/settings-panel-data-state-view";
import { SettingsPanelSection } from "../components/settings-panel-section";
import { SETTINGS_WRITE_UNAVAILABLE_MESSAGE } from "../components/settings-write-outcome-alert";
import {
  classifySettingsPanelError,
  classifySettingsPanelRead,
  SettingsPanelDataState,
} from "../lib/settings-panel-data-state";

const OTHER_LABS_SUBJECT = "your Labs settings";

export function OtherLabsSettingsPanel() {
  const setting = useFrustrationSetting();
  const saveSetting = useSetFrustrationSetting();
  const [saveState, setSaveState] = useState<SettingsPanelDataState | null>(
    null
  );

  const dataState = classifySettingsPanelRead({
    error: setting.error,
    hasData: setting.data !== undefined,
    isEmpty: false,
    isPending: setting.isPending,
  });

  const handleToggle = async (nextChecked: boolean) => {
    setSaveState(null);
    try {
      await saveSetting.mutateAsync(nextChecked);
    } catch (error) {
      setSaveState(classifySettingsPanelError(error));
    }
  };

  return (
    <SettingsPanelSection
      description="Try experimental organization features before they become generally available."
      title="Other Labs Settings"
    >
      {dataState === SettingsPanelDataState.Ready && setting.data ? (
        <>
          {saveState === null ? null : <SaveOutcomeAlert state={saveState} />}
          <SessionFrustrationToggleCard
            checked={setting.data.calculateSessionFrustration}
            hasSaveError={saveState === SettingsPanelDataState.Failed}
            isSaving={saveSetting.isPending}
            onToggle={handleToggle}
          />
        </>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Experimental analysis</CardTitle>
            <CardDescription>
              Labs settings may change as we learn from early usage.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SettingsPanelDataStateView
              onRetry={() => {
                setting.refetch();
              }}
              state={dataState}
              subject={OTHER_LABS_SUBJECT}
            />
          </CardContent>
        </Card>
      )}
    </SettingsPanelSection>
  );
}

function SaveOutcomeAlert({
  state,
}: Readonly<{ state: SettingsPanelDataState }>) {
  if (state === SettingsPanelDataState.Forbidden) {
    return (
      <Alert variant="error">
        <AlertDescription>
          That change needs an organization admin. Your setting is unchanged.
        </AlertDescription>
      </Alert>
    );
  }
  if (state === SettingsPanelDataState.Unavailable) {
    return (
      <Alert variant="error">
        <AlertDescription>
          {SETTINGS_WRITE_UNAVAILABLE_MESSAGE}
        </AlertDescription>
      </Alert>
    );
  }
  return null;
}
