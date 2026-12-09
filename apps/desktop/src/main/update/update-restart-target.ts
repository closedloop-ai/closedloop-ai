import type { PackagedUpdateState } from "./packaged-update-state.js";

export type UpdateRestartTargetInput = {
  applyingUpdate: boolean;
  autoInstallOnAppQuit: boolean;
  currentVersion: string;
  state: PackagedUpdateState;
};

export function resolveUpdateRestartTargetVersion(
  input: UpdateRestartTargetInput
): string | undefined {
  const { version, downloaded } = input.state;
  if (!(downloaded && version) || version === input.currentVersion) {
    return undefined;
  }
  if (input.applyingUpdate || input.autoInstallOnAppQuit) {
    return version;
  }
  return undefined;
}
