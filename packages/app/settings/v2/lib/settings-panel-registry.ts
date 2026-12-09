import {
  isSettingsPanelId,
  SETTINGS_PANEL_IDS,
  type SettingsPanelCapability,
  type SettingsPanelHost,
  type SettingsPanelId,
  type SettingsPanelIntent,
} from "@repo/api/src/types/settings-panel";
import type { LucideIcon } from "lucide-react";
import type { ComponentType } from "react";

export type SettingsPanelProps = {
  intent: SettingsPanelIntent;
};

export type SettingsPanelComponent = ComponentType<SettingsPanelProps>;

export type SettingsPanelDescriptor = {
  id: SettingsPanelId;
  icon: LucideIcon;
  hosts: readonly SettingsPanelHost[];
  requiredCapability: SettingsPanelCapability;
  Panel: SettingsPanelComponent;
};

export type SettingsPanelRegistry = {
  get: (id: SettingsPanelId) => SettingsPanelDescriptor | undefined;
  has: (id: SettingsPanelId) => boolean;
  ids: readonly SettingsPanelId[];
};

export class SettingsPanelRegistryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SettingsPanelRegistryError";
  }
}

export function defineSettingsPanel(
  descriptor: SettingsPanelDescriptor
): SettingsPanelDescriptor {
  return Object.freeze({
    ...descriptor,
    hosts: Object.freeze([...descriptor.hosts]),
  });
}

export function createSettingsPanelRegistry(
  descriptors: readonly SettingsPanelDescriptor[]
): SettingsPanelRegistry {
  const byId = new Map<SettingsPanelId, SettingsPanelDescriptor>();

  for (const descriptor of descriptors) {
    if (!isSettingsPanelId(descriptor.id)) {
      throw new SettingsPanelRegistryError(
        `Settings panel "${descriptor.id}" is not a known panel id.`
      );
    }
    if (byId.has(descriptor.id)) {
      throw new SettingsPanelRegistryError(
        `Settings panel "${descriptor.id}" is registered more than once.`
      );
    }
    byId.set(descriptor.id, descriptor);
  }

  const ids = SETTINGS_PANEL_IDS.filter((id) => byId.has(id));

  return Object.freeze({
    get: (id: SettingsPanelId) => byId.get(id),
    has: (id: SettingsPanelId) => byId.has(id),
    ids,
  });
}

export function assertSettingsPanelRegistryComplete(
  registry: SettingsPanelRegistry
): void {
  const missing = SETTINGS_PANEL_IDS.filter((id) => !registry.has(id));
  if (missing.length > 0) {
    throw new SettingsPanelRegistryError(
      `Settings panel registry is missing: ${missing.join(", ")}.`
    );
  }
}

export function assertSettingsPanelRegistryCompleteForHost(
  registry: SettingsPanelRegistry,
  host: SettingsPanelHost,
  unavailableOnHost: readonly SettingsPanelId[]
): void {
  const missing = SETTINGS_PANEL_IDS.filter(
    (id) => !(registry.has(id) || unavailableOnHost.includes(id))
  );
  if (missing.length > 0) {
    throw new SettingsPanelRegistryError(
      `Settings panel registry for ${host} is missing: ${missing.join(", ")}. Register the panel, or list it as unavailable on this host.`
    );
  }
}
