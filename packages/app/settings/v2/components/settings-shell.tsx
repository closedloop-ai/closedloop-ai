"use client";

import {
  SETTINGS_PANEL_LABEL,
  type SettingsActorCapabilities,
  type SettingsPanelHost,
  type SettingsPanelId,
  SettingsPanelResolutionStatus,
} from "@repo/api/src/types/settings-panel";
import {
  buildSettingsPanelRoute,
  resolveSettingsCloseRoute,
  type SettingsRouteParams,
} from "@repo/api/src/types/settings-route-links";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@repo/design-system/components/ui/dialog";
import { useNavigation } from "@repo/navigation/use-navigation";
import { useOrgPath } from "@repo/navigation/use-org-path";
import { Suspense } from "react";
import { useSettingsFocusRestoration } from "../hooks/use-settings-focus-restoration";
import { useSettingsFragmentScroll } from "../hooks/use-settings-fragment-scroll";
import { buildSettingsNavigationModel } from "../lib/settings-navigation-model";
import type { SettingsPanelRegistry } from "../lib/settings-panel-registry";
import { resolveSettingsPanel } from "../lib/settings-panel-resolution";
import {
  type SettingsDismissal,
  SettingsDismissMode,
} from "./settings-dismissal";
import { SettingsModalNavigation } from "./settings-modal-navigation";
import {
  SettingsPanelErrorBoundary,
  SettingsPanelLoading,
} from "./settings-panel-boundary";
import { SettingsPanelStatusView } from "./settings-panel-status-view";

export type SettingsShellProps = {
  registry: SettingsPanelRegistry;
  routeParams: SettingsRouteParams;
  host: SettingsPanelHost;
  capabilities: SettingsActorCapabilities;
  dismissal: SettingsDismissal;
  onRetryCapabilities?: () => void;
  reportException?: (error: Error, componentStack?: string) => void;
};

const SETTINGS_DIALOG_DESCRIPTION =
  "Manage your user and organization settings.";

export function SettingsShell({
  registry,
  routeParams,
  host,
  capabilities,
  dismissal,
  onRetryCapabilities,
  reportException,
}: Readonly<SettingsShellProps>) {
  const buildOrgPath = useOrgPath();
  const { navigate } = useNavigation();
  const restoreFocus = useSettingsFocusRestoration(dismissal.mode);
  useSettingsFragmentScroll();
  const context = { registry, host, capabilities };

  const resolution = resolveSettingsPanel({
    ...context,
    requestedPanel: routeParams.requestedPanel,
  });
  const groups = buildSettingsNavigationModel(context);
  const closeHref = resolveSettingsCloseRoute(routeParams, buildOrgPath);

  const buildPanelHref = (panelId: SettingsPanelId) =>
    buildOrgPath(
      buildSettingsPanelRoute({
        panel: panelId,
        returnTo: routeParams.returnTo,
      })
    );

  const dismiss = () => {
    if (dismissal.mode === SettingsDismissMode.Overlay) {
      dismissal.onDismiss();
      return;
    }
    navigate(closeHref);
  };

  const recovery =
    resolution.fallbackPanelId === null
      ? null
      : {
          href: buildPanelHref(resolution.fallbackPanelId),
          label: SETTINGS_PANEL_LABEL[resolution.fallbackPanelId],
        };

  const descriptor =
    resolution.panelId === null ? undefined : registry.get(resolution.panelId);
  const Panel = descriptor?.Panel;

  return (
    <Dialog
      onOpenChange={(open) => {
        if (!open) {
          dismiss();
        }
      }}
      open
    >
      <DialogContent
        className="grid grid-cols-1 grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-y-auto overflow-x-hidden p-0 md:grid-cols-[240px_minmax(0,1fr)] md:grid-rows-1 md:overflow-hidden"
        data-testid="settings-shell"
        onCloseAutoFocus={restoreFocus}
        showCloseButton={false}
        size="xlarge"
      >
        <DialogTitle asChild>
          <h1 className="sr-only">Settings</h1>
        </DialogTitle>
        <DialogDescription className="sr-only">
          {SETTINGS_DIALOG_DESCRIPTION}
        </DialogDescription>

        <SettingsModalNavigation
          activePanelId={resolution.panelId}
          buildPanelHref={buildPanelHref}
          closeHref={closeHref}
          dismissal={dismissal}
          groups={groups}
          onDismiss={dismiss}
          registry={registry}
        />

        <div className="min-h-0 min-w-0 md:overflow-y-auto">
          <div className="@container/settings-panel mx-auto w-full max-w-4xl p-8 lg:p-10">
            {Panel === undefined ||
            resolution.status !== SettingsPanelResolutionStatus.Ready ? (
              <SettingsPanelStatusView
                host={host}
                onRetryCapabilities={onRetryCapabilities}
                recovery={recovery}
                resolution={resolution}
              />
            ) : (
              <SettingsPanelErrorBoundary
                key={resolution.panelId}
                reportException={reportException}
              >
                <Suspense fallback={<SettingsPanelLoading />}>
                  <Panel intent={routeParams.intent} />
                </Suspense>
              </SettingsPanelErrorBoundary>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
