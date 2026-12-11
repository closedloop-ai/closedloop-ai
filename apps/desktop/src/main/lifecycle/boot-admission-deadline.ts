import { gatewayLog } from "../logging/gateway-logger.js";

export const BOOT_ADMISSION_DEADLINE_MS = 10_000;

export type BootAdmissionOptions = {
  whenWindowRevealed: () => Promise<void>;
  deadlineMs?: number;
  onDeadline?: () => void;
};

export function whenBootAdmissionAllowed(
  options: BootAdmissionOptions
): Promise<void> {
  const deadlineMs = options.deadlineMs ?? BOOT_ADMISSION_DEADLINE_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let settled = false;

  return new Promise<void>((resolve) => {
    const settle = (viaDeadline: boolean): void => {
      if (settled) {
        return;
      }

      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      resolve();
      if (viaDeadline) {
        options.onDeadline?.();
      }
    };

    timer = setTimeout(() => settle(true), deadlineMs);
    try {
      options.whenWindowRevealed().then(
        () => settle(false),
        () => settle(false)
      );
    } catch {
      settle(false);
    }
  });
}

export function scheduleAfterBootAdmission(
  whenWindowRevealed: () => Promise<void>,
  bootWork: () => Promise<void>
): void {
  whenBootAdmissionAllowed({
    whenWindowRevealed,
    onDeadline: () =>
      gatewayLog.warn(
        "startup",
        `Admitting post-window boot tasks after ${BOOT_ADMISSION_DEADLINE_MS}ms with no window reveal`
      ),
  })
    .then(bootWork)
    .catch((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      gatewayLog.warn(
        "startup",
        `Post-window boot task scheduling failed: ${message}`
      );
    });
}
