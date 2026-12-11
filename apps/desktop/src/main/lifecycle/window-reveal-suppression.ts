export const E2E_NO_REVEAL_ARG = "--e2e-no-reveal";

export function isWindowRevealSuppressed(
  argv: readonly string[],
  options: { isPackaged: boolean }
): boolean {
  if (options.isPackaged) {
    return false;
  }
  return argv.includes(E2E_NO_REVEAL_ARG);
}

export function windowRevealSuppressedWebPreferences(suppressed: boolean): {
  backgroundThrottling?: false;
} {
  return suppressed ? { backgroundThrottling: false } : {};
}

export const SUPPRESSED_APP_ACTIVATIONS_KEY = "__clE2eSuppressedAppActivations";

export function recordSuppressedAppActivation(): void {
  const recorded: number | undefined = Reflect.get(
    globalThis,
    SUPPRESSED_APP_ACTIVATIONS_KEY
  );
  Reflect.set(globalThis, SUPPRESSED_APP_ACTIVATIONS_KEY, (recorded ?? 0) + 1);
}
