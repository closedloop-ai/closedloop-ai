export const HELPER_IDLE_TEARDOWN_MS = 60_000;

export type IdleTeardownTimer = {
  arm(): void;
  cancel(): void;
};

export function createIdleTeardownTimer(
  delayMs: number,
  onIdle: () => void
): IdleTeardownTimer {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const cancel = (): void => {
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
  };
  return {
    arm() {
      cancel();
      timer = setTimeout(() => {
        timer = null;
        onIdle();
      }, delayMs);
      timer.unref?.();
    },
    cancel,
  };
}
