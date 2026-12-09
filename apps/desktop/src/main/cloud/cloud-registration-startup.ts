import {
  BOOT_ADMISSION_DEADLINE_MS,
  whenBootAdmissionAllowed,
} from "../lifecycle/boot-admission-deadline.js";
import { gatewayLog } from "../logging/gateway-logger.js";

export class CloudRegistrationStartupCoordinator {
  private generation = 0;

  invalidate(): void {
    this.generation += 1;
  }

  async startAfterInitialUi(
    options: CloudRegistrationStartupOptions
  ): Promise<void> {
    const startGeneration = ++this.generation;
    await whenBootAdmissionAllowed({
      whenWindowRevealed: options.waitForWindowReveal,
      onDeadline: () =>
        gatewayLog.warn(
          "compute-target",
          `Starting cloud registration after ${BOOT_ADMISSION_DEADLINE_MS}ms with no window reveal`
        ),
    });
    await options.waitForInitialUi();
    await options.yieldToMainLoop();

    if (options.isShuttingDown()) {
      return;
    }
    if (!options.isCloudConnectionEnabled()) {
      return;
    }
    if (startGeneration !== this.generation) {
      return;
    }

    await options.startCloudRegistration();
  }
}

type CloudRegistrationStartupOptions = {
  isCloudConnectionEnabled: () => boolean;
  isShuttingDown: () => boolean;
  startCloudRegistration: () => Promise<void> | void;
  waitForWindowReveal: () => Promise<void>;
  waitForInitialUi: () => Promise<void>;
  yieldToMainLoop: () => Promise<void>;
};

export function logCloudRegistrationStartupFailure(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  gatewayLog.warn(
    "compute-target",
    `Cloud registration startup scheduling failed: ${message}`
  );
}
