import {
  SettingsActorRole,
  SettingsActorRoleStatus,
} from "@repo/api/src/types/settings-actor-role";
import {
  SettingsPanelCapability,
  SettingsPanelHost,
  SettingsPanelId,
  SettingsPanelResolutionStatus,
} from "@repo/api/src/types/settings-panel";
import { projectSettingsViewModel } from "@repo/api/src/types/settings-view-model";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { FeatureFlagAdapterProvider } from "../../../../shared/feature-flags/provider";
import { createSettingsPanelRegistry } from "../../lib/settings-panel-registry";
import { resolveSettingsPanel } from "../../lib/settings-panel-resolution";
import { useGovernanceSettingsPanels } from "../governance-settings-panels";

const OWNED_PANEL_IDS = ["custom-fields", "tags"] as const;

function wrapperWithFlags(enabled: readonly string[]) {
  return ({ children }: { children: ReactNode }) => (
    <FeatureFlagAdapterProvider
      adapter={{
        useFeatureFlagEnabled: (key: string) => enabled.includes(key),
      }}
    >
      {children}
    </FeatureFlagAdapterProvider>
  );
}

function panelsWithFlags(enabled: readonly string[]) {
  return renderHook(() => useGovernanceSettingsPanels(), {
    wrapper: wrapperWithFlags(enabled),
  }).result.current;
}

function capabilitiesFor(role: SettingsActorRole) {
  return projectSettingsViewModel({
    resolution: { role, status: SettingsActorRoleStatus.Resolved },
    staleSessionRole: false,
  }).capabilities;
}

describe("useGovernanceSettingsPanels", () => {
  it("registers both in contract navigation order", () => {
    const registry = createSettingsPanelRegistry(panelsWithFlags([]));

    expect([...registry.ids]).toEqual([...OWNED_PANEL_IDS]);
  });
});

describe("governance settings panel descriptors", () => {
  const panels = panelsWithFlags([]);
  const byId = new Map(panels.map((panel) => [panel.id, panel]));

  it("offers both panels on BOTH hosts", () => {
    for (const id of OWNED_PANEL_IDS) {
      const hosts = byId.get(id)?.hosts ?? [];
      expect(hosts.includes(SettingsPanelHost.Web), id).toBe(true);
      expect(hosts.includes(SettingsPanelHost.Desktop), id).toBe(true);
    }
  });

  it("asks for Read on every panel, leaving the denial to the policy table", () => {
    for (const id of OWNED_PANEL_IDS) {
      expect(byId.get(id)?.requiredCapability, id).toBe(
        SettingsPanelCapability.Read
      );
    }
  });
});

describe("governance panels resolved against the real role policy", () => {
  const registry = createSettingsPanelRegistry(panelsWithFlags([]));

  function resolve(panel: SettingsPanelId, role: SettingsActorRole) {
    return resolveSettingsPanel({
      capabilities: capabilitiesFor(role),
      host: SettingsPanelHost.Web,
      registry,
      requestedPanel: panel,
    }).status;
  }

  it("admits a member to Custom Fields and Tags, which the routes already allow", () => {
    expect(
      resolve(SettingsPanelId.CustomFields, SettingsActorRole.Member)
    ).toBe(SettingsPanelResolutionStatus.Ready);
    expect(resolve(SettingsPanelId.Tags, SettingsActorRole.Member)).toBe(
      SettingsPanelResolutionStatus.Ready
    );
  });
});
