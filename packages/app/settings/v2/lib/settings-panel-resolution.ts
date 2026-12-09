import { LOCALLY_AUTHORITATIVE_SETTINGS_PANEL_IDS } from "@repo/api/src/types/settings-domain";
import {
  DEFAULT_SETTINGS_PANEL_ID,
  isSettingsPanelId,
  SETTINGS_PANEL_IDS,
  type SettingsActorCapabilities,
  SettingsActorCapabilityStatus,
  type SettingsPanelHost,
  type SettingsPanelId,
  SettingsPanelResolutionStatus,
} from "@repo/api/src/types/settings-panel";
import type { SettingsPanelRegistry } from "./settings-panel-registry";

export type SettingsPanelResolution = {
  status: SettingsPanelResolutionStatus;
  requestedPanel: string | null;
  requestedPanelId: SettingsPanelId | null;
  evaluatedPanelId: SettingsPanelId | null;
  panelId: SettingsPanelId | null;
  fallbackPanelId: SettingsPanelId | null;
};

export type ResolveSettingsPanelInput = {
  registry: SettingsPanelRegistry;
  requestedPanel: string | null;
  host: SettingsPanelHost;
  capabilities: SettingsActorCapabilities;
};

export type SettingsPanelContext = Omit<
  ResolveSettingsPanelInput,
  "requestedPanel"
>;

export function evaluateSettingsPanelStatus(
  id: SettingsPanelId,
  context: SettingsPanelContext
): SettingsPanelResolutionStatus {
  const descriptor = context.registry.get(id);
  if (descriptor === undefined) {
    return SettingsPanelResolutionStatus.Unknown;
  }
  if (!descriptor.hosts.includes(context.host)) {
    return SettingsPanelResolutionStatus.Unavailable;
  }
  const locallyAuthoritative =
    LOCALLY_AUTHORITATIVE_SETTINGS_PANEL_IDS.includes(id);
  if (!locallyAuthoritative) {
    if (context.capabilities.status === SettingsActorCapabilityStatus.Pending) {
      return SettingsPanelResolutionStatus.Pending;
    }
    if (context.capabilities.status === SettingsActorCapabilityStatus.Error) {
      return SettingsPanelResolutionStatus.CapabilityError;
    }
    if (context.capabilities.unreadable?.includes(id)) {
      return SettingsPanelResolutionStatus.CapabilityError;
    }
  }
  const grants = context.capabilities.grants?.[id];
  if (grants === undefined && locallyAuthoritative) {
    return SettingsPanelResolutionStatus.Ready;
  }
  return (grants ?? []).includes(descriptor.requiredCapability)
    ? SettingsPanelResolutionStatus.Ready
    : SettingsPanelResolutionStatus.Forbidden;
}

function findFallbackPanelId(
  context: SettingsPanelContext
): SettingsPanelId | null {
  const candidates: readonly SettingsPanelId[] = [
    DEFAULT_SETTINGS_PANEL_ID,
    ...SETTINGS_PANEL_IDS,
  ];
  return (
    candidates.find(
      (id) =>
        evaluateSettingsPanelStatus(id, context) ===
        SettingsPanelResolutionStatus.Ready
    ) ?? null
  );
}

export function resolveSettingsPanel(
  input: ResolveSettingsPanelInput
): SettingsPanelResolution {
  const { requestedPanel, ...context } = input;
  const requestedPanelId = isSettingsPanelId(requestedPanel)
    ? requestedPanel
    : null;

  if (requestedPanel !== null && requestedPanelId === null) {
    return {
      status: SettingsPanelResolutionStatus.Unknown,
      requestedPanel,
      requestedPanelId: null,
      evaluatedPanelId: null,
      panelId: null,
      fallbackPanelId: findFallbackPanelId(context),
    };
  }

  const targetId = requestedPanelId ?? resolvePlainVisitTarget(context);
  const status = evaluateSettingsPanelStatus(targetId, context);

  if (status === SettingsPanelResolutionStatus.Ready) {
    return {
      status,
      requestedPanel,
      requestedPanelId,
      evaluatedPanelId: targetId,
      panelId: targetId,
      fallbackPanelId: targetId,
    };
  }

  return {
    status,
    requestedPanel,
    requestedPanelId,
    evaluatedPanelId: targetId,
    panelId: null,
    fallbackPanelId: findFallbackPanelId(context),
  };
}

function resolvePlainVisitTarget(
  context: SettingsPanelContext
): SettingsPanelId {
  if (
    evaluateSettingsPanelStatus(DEFAULT_SETTINGS_PANEL_ID, context) !==
    SettingsPanelResolutionStatus.Unavailable
  ) {
    return DEFAULT_SETTINGS_PANEL_ID;
  }
  return (
    SETTINGS_PANEL_IDS.find((id) =>
      context.registry.get(id)?.hosts.includes(context.host)
    ) ?? DEFAULT_SETTINGS_PANEL_ID
  );
}
