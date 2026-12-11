import { SettingsPanelId } from "@repo/api/src/types/settings-panel";
import { renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { FeatureFlagAdapterProvider } from "../../../../shared/feature-flags/provider";
import { fixturePanel } from "../../test-fixtures/settings-panel-fixtures";
import {
  SHARED_SETTINGS_PANEL_DESCRIPTORS,
  useSharedSettingsPanelRegistry,
} from "../use-settings-panel-registry";

const SHARED_IDS = [
  SettingsPanelId.ConnectedDevices,
  SettingsPanelId.Plugins,
  SettingsPanelId.OrganizationGeneral,
  SettingsPanelId.CustomFields,
  SettingsPanelId.Tags,
  SettingsPanelId.ApiKeys,
  SettingsPanelId.OtherLabs,
];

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

const WEB_EXTRA = Object.freeze([fixturePanel("profile")]);

describe("useSharedSettingsPanelRegistry", () => {
  it("registers all seven shared descriptors in contract order", () => {
    const { result } = renderHook(() => useSharedSettingsPanelRegistry(), {
      wrapper: wrapperWithFlags([]),
    });

    expect([...result.current.ids]).toEqual(SHARED_IDS);
    expect(result.current.ids).toHaveLength(
      SHARED_SETTINGS_PANEL_DESCRIPTORS.length
    );
    for (const descriptor of SHARED_SETTINGS_PANEL_DESCRIPTORS) {
      expect(result.current.get(descriptor.id)).toBe(descriptor);
    }
  });

  it("spreads the host's own descriptors into the same registry", () => {
    const { result } = renderHook(
      () => useSharedSettingsPanelRegistry(WEB_EXTRA),
      { wrapper: wrapperWithFlags([]) }
    );

    expect([...result.current.ids]).toEqual([
      SettingsPanelId.Profile,
      ...SHARED_IDS,
    ]);
  });
});
