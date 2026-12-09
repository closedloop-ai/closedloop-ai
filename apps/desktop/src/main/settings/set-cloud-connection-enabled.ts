export type CloudConnectionLifecycleDeps = {
  isGoldenMode: () => boolean;
  isEnabled: () => boolean;
  invalidateStartup: () => void;
  recordEnabled: (enabled: boolean) => void;
  stop: () => void;
  forgetIdentity: () => void;
  applyDisabledState: () => void;
  applyIdleState: () => void;
  restart: () => void;
};

export function setCloudConnectionEnabled(
  enabled: boolean,
  deps: CloudConnectionLifecycleDeps
): void {
  if (deps.isGoldenMode()) {
    return;
  }
  if (enabled && deps.isEnabled()) {
    return;
  }
  deps.invalidateStartup();
  deps.recordEnabled(enabled);
  if (!enabled) {
    deps.stop();
    deps.forgetIdentity();
    deps.applyDisabledState();
    return;
  }
  deps.applyIdleState();
  deps.restart();
}
