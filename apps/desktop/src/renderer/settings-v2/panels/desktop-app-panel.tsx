import { SettingsPanelDataStateView } from "@repo/app/settings/v2/components/settings-panel-data-state-view";
import { SettingsPanelSection } from "@repo/app/settings/v2/components/settings-panel-section";
import { SettingsPanelDataState } from "@repo/app/settings/v2/lib/settings-panel-data-state";
import { useCallback, useEffect, useRef, useState } from "react";
import { BinaryPathsTab } from "../../components/settings/binary-paths-tab";
import { DataSyncTab } from "../../components/settings/data-sync-tab";
import { RelayGatewayTab } from "../../components/settings/relay-gateway-tab";
import { SecurityTab } from "../../components/settings/security-tab";

export function DesktopAppPanel() {
  const [settings, setSettings] = useState<Record<string, unknown> | null>(
    null
  );
  const [readState, setReadState] = useState<SettingsPanelDataState>(
    SettingsPanelDataState.Loading
  );
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const readSettings = useCallback(() => {
    setReadState(SettingsPanelDataState.Loading);
    window.desktopApi
      .getSettings()
      .then((value) => {
        if (mountedRef.current) {
          setSettings(value as Record<string, unknown>);
          setReadState(SettingsPanelDataState.Ready);
        }
      })
      .catch(() => {
        if (mountedRef.current) {
          setReadState(SettingsPanelDataState.Failed);
        }
      });
  }, []);

  useEffect(() => {
    readSettings();
  }, [readSettings]);

  return (
    <SettingsPanelSection
      description="Settings this copy of the desktop app keeps on your machine."
      title="Desktop App"
    >
      <div className="flex flex-col gap-10">
        {readState === SettingsPanelDataState.Ready ? (
          <>
            <SecurityTab onSettingsChange={setSettings} settings={settings} />
            <RelayGatewayTab
              active
              onSettingsChange={setSettings}
              settings={settings}
            />
          </>
        ) : (
          <SettingsPanelDataStateView
            onRetry={readSettings}
            state={readState}
            subject="this machine's desktop settings"
          />
        )}
        <DataSyncTab />
        <BinaryPathsTab />
      </div>
    </SettingsPanelSection>
  );
}
