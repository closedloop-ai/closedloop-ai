// the first main-process poll, a minute later, instead (ISS-14772). The

export const DEFAULT_BOOT_IMPORT_WATCHDOG_MS = 30 * 60_000;

export type BootImportLifecycleHooks = {
  timeoutMs?: number;
  isStopped: () => boolean;
  currentGeneration: () => number;
  isPaused: () => boolean;
  isAdvancing: () => boolean;
  onComplete: () => void;
  // run; ISS-8601 re-arms post-boot maintenance from this arm for the first
  // main-process poll (ISS-14772), without claiming readiness.
  onTimeout: () => void;
  onRetriesExhausted: () => void;
  log: (message: string) => void;
};

export class BootImportLifecycle {
  private readonly hooks: BootImportLifecycleHooks;
  private timer: NodeJS.Timeout | null = null;
  private completed = false;
  private timedOut = false;
  private retriesExhausted = false;
  private sawRetriesExhausted = false;

  constructor(hooks: BootImportLifecycleHooks) {
    this.hooks = hooks;
  }

  isComplete(): boolean {
    return this.completed;
  }

  isTimedOut(): boolean {
    return this.timedOut;
  }

  isRetriesExhausted(): boolean {
    return this.retriesExhausted;
  }

  noteRetriesExhausted(generation: number): void {
    if (
      this.hooks.isStopped() ||
      this.hooks.currentGeneration() !== generation
    ) {
      return;
    }
    if (this.completed || this.retriesExhausted) {
      return;
    }
    this.sawRetriesExhausted = true;
  }

  reset(): void {
    this.clear();
    this.completed = false;
    this.timedOut = false;
    this.retriesExhausted = false;
    this.sawRetriesExhausted = false;
  }

  settle(generation: number): void {
    if (
      this.hooks.isStopped() ||
      this.hooks.currentGeneration() !== generation
    ) {
      return;
    }
    this.clear();
    if (this.completed || this.retriesExhausted) {
      return;
    }
    if (this.sawRetriesExhausted) {
      this.retriesExhausted = true;
      this.hooks.log(
        "boot import settled with source files left behind after their re-drive budget was spent; surfacing the degraded partial-import state (no post-boot maintenance, no cloud-read cutover) — the catch-up poll and the next launch still retry them"
      );
      this.hooks.onRetriesExhausted();
      return;
    }
    if (this.timedOut) {
      this.hooks.log(
        "boot import settled after the watchdog had already given up on it; keeping the degraded timed-out terminal (no cloud-read cutover; maintenance is re-armed separately by the timeout arm) rather than upgrading a late settle to complete"
      );
      return;
    }
    this.completed = true;
    this.hooks.onComplete();
  }

  arm(generation: number): void {
    this.clear();
    const timeoutMs = this.hooks.timeoutMs ?? DEFAULT_BOOT_IMPORT_WATCHDOG_MS;
    let timer: NodeJS.Timeout;
    const onFire = () => {
      if (this.timer === timer) {
        this.timer = null;
      }
      if (
        this.hooks.isStopped() ||
        this.hooks.currentGeneration() !== generation
      ) {
        return;
      }
      if (this.hooks.isPaused()) {
        this.hooks.log(
          `boot import watchdog fired after ${Math.round(timeoutMs / 1000)}s while paused; re-arming (a deliberate pause is not a wedge)`
        );
        this.arm(generation);
        return;
      }
      if (this.hooks.isAdvancing()) {
        this.hooks.log(
          `boot import watchdog fired after ${Math.round(timeoutMs / 1000)}s while the import was still advancing; re-arming (a large first launch is not a wedge)`
        );
        this.arm(generation);
        return;
      }
      this.markTimedOut();
    };
    timer = setTimeout(onFire, timeoutMs);
    timer.unref?.();
    this.timer = timer;
  }

  clear(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /**
   * The watchdog gave up — the import never settled within the window. This
   * deliberately does NOT flip `completed` and does NOT fire `onComplete`, which
   * would claim readiness over sources that were never imported AND would queue
   * post-boot maintenance onto the still-wedged boundary, stranding the splash in
   * Compute. It flips the degraded `timedOut` signal instead so the splash
   * resolves into its graceful partial-import outcome; the still-running
   * collectors keep filling the DB.
   *
   * ISS-8601: the maintenance half is re-armed by the `onTimeout` consumer for
   * the first main-process poll (ISS-14772), which is a different moment and
   * therefore a different question. The readiness claim is not re-armed with
   * it, and never is.
   */
  private markTimedOut(): void {
    if (this.completed || this.timedOut || this.retriesExhausted) {
      return;
    }
    this.timedOut = true;
    this.hooks.log(
      "boot import watchdog fired; the import did not settle, surfacing the graceful partial-import state so the splash cannot hang (collectors keep running)"
    );
    this.hooks.onTimeout();
  }
}
