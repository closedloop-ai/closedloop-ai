import "server-only";

import {
  projectSettingsViewModel,
  type SettingsViewModel,
} from "@repo/api/src/types/settings-view-model";
import {
  type ReadSettingsActorRoleInput,
  readSettingsActorRole,
} from "./settings-actor-role-service";

export async function buildSettingsViewModel(
  input: ReadSettingsActorRoleInput
): Promise<SettingsViewModel> {
  const read = await readSettingsActorRole(input);
  return projectSettingsViewModel({
    resolution: read.resolution,
    staleSessionRole: read.staleSessionRole,
  });
}
