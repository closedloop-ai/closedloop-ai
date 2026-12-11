import {
  SettingsActorRole,
  SettingsActorRoleStatus,
} from "@repo/api/src/types/settings-actor-role";
import { projectSettingsViewModel } from "@repo/api/src/types/settings-view-model";
import type { Meta, StoryObj } from "@storybook/react";
import { customFieldKeys } from "../../../custom-fields/hooks/use-custom-fields";
import { tagKeys } from "../../../tags/hooks/use-tags";
import { userKeys } from "../../../users/hooks/use-users";
import { settingsViewModelKeys } from "../hooks/use-settings-view-model";
import { CustomFieldsPanel } from "../panels/custom-fields/custom-fields-panel";
import { TagsPanel } from "../panels/tags/tags-panel";
import {
  buildCustomFieldFixture,
  buildTagFixture,
} from "../test-fixtures/governance-panel-fixtures";

const FIELD = buildCustomFieldFixture({ createdById: null });
const TAG = buildTagFixture();

function viewModelFor(role: SettingsActorRole) {
  return projectSettingsViewModel({
    resolution: { role, status: SettingsActorRoleStatus.Resolved },
    staleSessionRole: false,
  });
}

function cacheFor(role: SettingsActorRole) {
  return [
    [settingsViewModelKeys.viewModel(), viewModelFor(role)],
    [customFieldKeys.list({}), [FIELD]],
    [userKeys.organizationUsers(), []],
    [tagKeys.list({}), [TAG]],
  ] as const;
}

const meta: Meta<typeof CustomFieldsPanel> = {
  component: CustomFieldsPanel,
  tags: ["deprecated", "autodocs"],
  parameters: {
    appCore: { queryData: cacheFor(SettingsActorRole.Admin) },
    layout: "padded",
  },
  title: "Composites v1.0/Settings/Governance Settings Panels",
};

export default meta;

type Story = StoryObj<typeof CustomFieldsPanel>;

export const CustomFieldsAdmin: Story = {};

export const CustomFieldsMember: Story = {
  parameters: {
    appCore: { queryData: cacheFor(SettingsActorRole.Member) },
  },
};

export const Tags: Story = {
  render: () => <TagsPanel />,
};
