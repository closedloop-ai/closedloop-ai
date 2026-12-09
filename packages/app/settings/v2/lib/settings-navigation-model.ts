import {
  SETTINGS_PANEL_GROUP_MEMBERS,
  SETTINGS_PANEL_GROUP_ORDER,
  SettingsActorCapabilityStatus,
  type SettingsPanelGroup,
  type SettingsPanelId,
  SettingsPanelResolutionStatus,
} from "@repo/api/src/types/settings-panel";
import {
  evaluateSettingsPanelStatus,
  type ResolveSettingsPanelInput,
} from "./settings-panel-resolution";

export type SettingsNavigationEntry = {
  id: SettingsPanelId;
  status: SettingsPanelResolutionStatus;
  navigable: boolean;
  ownsCapabilityError: boolean;
};

export type SettingsNavigationGroupModel = {
  group: SettingsPanelGroup;
  entries: readonly SettingsNavigationEntry[];
};

type SettingsNavigationPolicy = {
  offered: boolean;
  navigable: boolean;
};

const SETTINGS_NAVIGATION_POLICY: Record<
  SettingsPanelResolutionStatus,
  SettingsNavigationPolicy
> = {
  [SettingsPanelResolutionStatus.Ready]: { navigable: true, offered: true },
  [SettingsPanelResolutionStatus.Pending]: { navigable: false, offered: true },
  [SettingsPanelResolutionStatus.CapabilityError]: {
    navigable: false,
    offered: true,
  },
  [SettingsPanelResolutionStatus.Unknown]: { navigable: false, offered: false },
  [SettingsPanelResolutionStatus.Unavailable]: {
    navigable: false,
    offered: false,
  },
  [SettingsPanelResolutionStatus.Forbidden]: {
    navigable: false,
    offered: false,
  },
};

export function buildSettingsNavigationModel(
  context: Omit<ResolveSettingsPanelInput, "requestedPanel">
): readonly SettingsNavigationGroupModel[] {
  const models: SettingsNavigationGroupModel[] = [];

  for (const group of SETTINGS_PANEL_GROUP_ORDER) {
    const entries: SettingsNavigationEntry[] = [];
    for (const id of SETTINGS_PANEL_GROUP_MEMBERS[group]) {
      const status = evaluateSettingsPanelStatus(id, context);
      const policy = SETTINGS_NAVIGATION_POLICY[status];
      if (policy.offered) {
        entries.push({
          id,
          status,
          navigable: policy.navigable,
          ownsCapabilityError:
            status === SettingsPanelResolutionStatus.CapabilityError &&
            context.capabilities.status !== SettingsActorCapabilityStatus.Error,
        });
      }
    }
    if (entries.length > 0) {
      models.push({ group, entries });
    }
  }

  return models;
}
