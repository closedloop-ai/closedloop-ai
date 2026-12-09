"use client";

import {
  SettingsPanelCapability,
  SettingsPanelHost,
  SettingsPanelId,
} from "@repo/api/src/types/settings-panel";
import { Building2Icon } from "lucide-react";
import { lazy } from "react";
import { SettingsPanelSection } from "../../components/settings-panel-section";
import { defineSettingsPanel } from "../../lib/settings-panel-registry";

const OrganizationProfileCard = lazy(() =>
  import("./organization-profile-card").then((module) => ({
    default: module.OrganizationProfileCard,
  }))
);

function OrganizationGeneralPanel() {
  return (
    <SettingsPanelSection
      description="Manage the company profile shared across Closedloop."
      title="General"
    >
      <OrganizationProfileCard />
    </SettingsPanelSection>
  );
}

export const organizationGeneralPanel = defineSettingsPanel({
  hosts: [SettingsPanelHost.Web],
  icon: Building2Icon,
  id: SettingsPanelId.OrganizationGeneral,
  Panel: OrganizationGeneralPanel,
  requiredCapability: SettingsPanelCapability.Read,
});
