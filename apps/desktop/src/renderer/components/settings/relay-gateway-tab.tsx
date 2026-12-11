import { Section } from "@closedloop-ai/design-system/components/ui/layout/section";
import { Switch } from "@closedloop-ai/design-system/components/ui/switch";
import { useEffect, useRef, useState } from "react";
import { cleanIpcError, readBooleanField } from "../../clean-ipc-error";
import { useCloudStatus } from "../../hooks/use-cloud-status";
import {
  useCloudSyncBacklog,
  useCloudSyncProgress,
} from "../../hooks/use-cloud-sync-progress";
import { useComputeTargetLinkBlock } from "../../hooks/use-compute-target-link-block";
import { ComputeTargetLinkBlockAlert } from "./compute-target-link-block-alert";
import { ConnectionStatusSection } from "./connection-status-section";
import { GatewayProfilesCard } from "./gateway-profiles-card";
import { ConfigRow } from "./settings-config-row";

export function RelayGatewayTab({
  active,
  settings,
  onSettingsChange,
}: {
  active: boolean;
  settings: Record<string, unknown> | null;
  onSettingsChange?: (s: Record<string, unknown>) => void;
}) {
  const [runtime, setRuntime] = useState<Record<string, unknown> | null>(null);
  const [connectionEnabled, setConnectionEnabled] = useState<boolean | null>(
    null
  );
  const [hooksEnabled, setHooksEnabled] = useState(false);
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [hooksError, setHooksError] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);
  const userToggled = useRef(false);
  const cloudSyncProgress = useCloudSyncProgress(active);
  const cloudSyncBacklog = useCloudSyncBacklog(active);
  const computeTargetLinkBlock = useComputeTargetLinkBlock(active);
  const cloudStatus = useCloudStatus(active);

  useEffect(() => {
    let cancelled = false;
    const shouldApply = () => !(cancelled || userToggled.current);
    const applyConnection = (enabled: unknown) => {
      if (shouldApply()) {
        setConnectionEnabled(Boolean(enabled));
      }
    };
    const applyHooks = (h: unknown) => {
      if (shouldApply()) {
        setHooksEnabled(Boolean(h));
      }
    };
    const markInitialized = () => {
      if (!cancelled) {
        setInitialized(true);
      }
    };
    window.desktopApi
      .getRuntimeStatus()
      .then((r) => {
        if (!cancelled) {
          setRuntime(r as Record<string, unknown>);
        }
      })
      .catch(() => {});
    Promise.allSettled([
      window.desktopApi.getCloudConnectionEnabled().then(applyConnection),
      window.desktopApi.getAgentMonitorHooksEnabled().then(applyHooks),
    ])
      .then(markInitialized)
      .catch(markInitialized);
    return () => {
      cancelled = true;
    };
  }, []);

  const handleConnectionToggle = async (next: boolean) => {
    userToggled.current = true;
    setConnectionError(null);
    try {
      const result = await window.desktopApi.setCloudConnectionEnabled(next);
      setConnectionEnabled(readBooleanField(result, "enabled", next));
    } catch (err) {
      setConnectionError(
        cleanIpcError(err, "Failed to update cloud connection")
      );
    }
  };

  const handleHooksToggle = async (next: boolean) => {
    userToggled.current = true;
    setHooksError(null);
    try {
      const result = await window.desktopApi.setAgentMonitorHooksEnabled(next);
      if (result.ok === false) {
        setHooksError(result.error ?? "Failed to update session tracking");
      }
      setHooksEnabled(Boolean(result.enabled));
    } catch (err) {
      setHooksError(cleanIpcError(err, "Failed to update session tracking"));
    }
  };

  return (
    <div className="mt-4 space-y-4">
      <ComputeTargetLinkBlockAlert block={computeTargetLinkBlock} />
      <ConnectionStatusSection
        cloudConnectionEnabled={connectionEnabled}
        cloudStatus={cloudStatus}
        cloudSyncBacklog={cloudSyncBacklog}
        cloudSyncProgress={cloudSyncProgress}
        gatewayHealthy={runtime?.gatewayHealthy}
        gatewayPort={runtime?.port}
        security={runtime?.connectionSecurity}
        serverAlive={runtime?.serverAlive}
      />

      <Section
        contentClassName="space-y-3"
        description="The relay and API endpoints this desktop uses to reach the cloud. Change these only when pointing at a different environment, such as switching between a local and a hosted relay."
        title="Configuration"
      >
        <ConfigRow
          label="Compute Target"
          mono
          value={runtime?.targetId as string}
        />
        <ConfigRow
          label="API Origin"
          mono
          value={settings?.apiOrigin as string}
        />
      </Section>

      <GatewayProfilesCard
        onSettingsChange={onSettingsChange}
        settings={settings}
      />

      <div className="space-y-3">
        <div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-sm">Cloud Connection</p>
              <p className="text-[var(--muted-foreground)] text-xs">
                Enable cloud relay connection
              </p>
            </div>
            <Switch
              aria-label="Cloud Connection"
              checked={connectionEnabled === true}
              disabled={!initialized}
              onCheckedChange={handleConnectionToggle}
            />
          </div>
          {connectionError && (
            <p className="mt-1 text-[var(--destructive)] text-xs">
              {connectionError}
            </p>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between">
            <div>
              <p className="font-medium text-sm">
                Claude Code Session Tracking
              </p>
              <p className="text-[var(--muted-foreground)] text-xs">
                Receive live session events from Claude Code
              </p>
            </div>
            <Switch
              aria-label="Claude Code Session Tracking"
              checked={hooksEnabled}
              disabled={!initialized}
              onCheckedChange={handleHooksToggle}
            />
          </div>
          {hooksError && (
            <p className="mt-1 text-[var(--destructive)] text-xs">
              {hooksError}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
