import { isRendererRecentlyActive } from "../renderer-activity-window.js";
import { delay, yieldToMainLoop } from "../util/main-loop-scheduling.js";
import { WindowRevealReason } from "./initial-window-reveal-gate.js";

const RENDERER_INPUT_QUIET_WINDOW_MS = 750;
const RENDERER_BACKGROUND_SLOT_MAX_DEFER_MS = 2000;
const RENDERER_LIVE_DB_IDLE_FAIL_OPEN_MS = 2000;
const CLOUD_SOCKET_DASHBOARD_READY_FAIL_OPEN_MS = 2000;
const INITIAL_WINDOW_REVEAL_FAIL_OPEN_MS = 2000;
const INITIAL_DASHBOARD_DATA_FAIL_OPEN_MS = 10_000;

export class RendererReadinessGates {
  private initialDashboardDataServed = false;
  private readonly initialDashboardDataResolvers = new Set<() => void>();
  private initialRendererLiveDbIdle = false;
  private readonly initialRendererLiveDbIdleResolvers = new Set<() => void>();
  private lastRendererUserInputAtMs = 0;
  private lastRendererDbReadAtMs = 0;
  private initialCollectorImportComplete = false;
  private initialRendererMounted = false;
  private readonly initialRendererMountedResolvers = new Set<() => void>();

  private readonly log: RendererReadinessGatesLog;

  constructor(log: RendererReadinessGatesLog) {
    this.log = log;
  }

  whenInitialDashboardDataServed(): Promise<void> {
    if (this.initialDashboardDataServed) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      this.initialDashboardDataResolvers.add(resolve);
    });
  }

  notifyInitialDashboardDataServed(): void {
    if (this.initialDashboardDataServed) {
      return;
    }

    this.initialDashboardDataServed = true;
    this.log.info("startup", "Initial dashboard DB data served");
    for (const resolve of this.initialDashboardDataResolvers) {
      resolve();
    }
    this.initialDashboardDataResolvers.clear();
  }

  waitForInitialDashboardDataServedOrTimeout(context: string): Promise<void> {
    return this.raceWithFailOpen(
      () => this.whenInitialDashboardDataServed(),
      INITIAL_DASHBOARD_DATA_FAIL_OPEN_MS,
      () => this.initialDashboardDataServed,
      () =>
        this.log.warn(
          "startup",
          `${context} continuing after ${INITIAL_DASHBOARD_DATA_FAIL_OPEN_MS}ms initial dashboard data timeout`
        )
    );
  }

  whenInitialRendererLiveDbIdle(): Promise<void> {
    if (this.initialRendererLiveDbIdle) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      this.initialRendererLiveDbIdleResolvers.add(resolve);
    });
  }

  notifyInitialRendererLiveDbIdle(): void {
    if (this.initialRendererLiveDbIdle) {
      return;
    }

    this.initialRendererLiveDbIdle = true;
    this.lastRendererUserInputAtMs = Date.now();
    this.log.info("startup", "Renderer live DB idle reached");
    for (const resolve of this.initialRendererLiveDbIdleResolvers) {
      resolve();
    }
    this.initialRendererLiveDbIdleResolvers.clear();
  }

  waitForInitialRendererLiveDbIdleOrTimeout(context: string): Promise<void> {
    return this.raceWithFailOpen(
      () => this.whenInitialRendererLiveDbIdle(),
      RENDERER_LIVE_DB_IDLE_FAIL_OPEN_MS,
      () => this.initialRendererLiveDbIdle,
      () =>
        this.log.warn(
          "startup",
          `${context} continuing after ${RENDERER_LIVE_DB_IDLE_FAIL_OPEN_MS}ms renderer live DB idle timeout`
        )
    );
  }

  async whenInitialDashboardBackgroundWorkAllowed(): Promise<void> {
    await this.waitForInitialDashboardDataServedOrTimeout(
      "initial dashboard background work"
    );
    await this.waitForInitialRendererLiveDbIdleOrTimeout(
      "initial dashboard background work"
    );
    await this.waitForRendererBackgroundSlot();
  }

  notifyRendererUserInput(): void {
    this.lastRendererUserInputAtMs = Date.now();
  }

  notifyRendererDbRead(): void {
    this.lastRendererDbReadAtMs = Date.now();
  }

  hasRecentRendererRead(): boolean {
    return isRendererRecentlyActive(
      Date.now(),
      this.lastRendererDbReadAtMs,
      this.lastRendererUserInputAtMs,
      RENDERER_INPUT_QUIET_WINDOW_MS
    );
  }

  async waitForRendererBackgroundSlot(): Promise<void> {
    const startedAt = Date.now();
    await yieldToMainLoop();
    while (true) {
      const now = Date.now();
      const msSinceInput = now - this.lastRendererUserInputAtMs;
      const remainingQuietMs = RENDERER_INPUT_QUIET_WINDOW_MS - msSinceInput;
      if (remainingQuietMs <= 0) {
        return;
      }
      const remainingDeferralMs =
        RENDERER_BACKGROUND_SLOT_MAX_DEFER_MS - (now - startedAt);
      if (remainingDeferralMs <= 0) {
        return;
      }
      await delay(Math.min(remainingQuietMs, remainingDeferralMs));
    }
  }

  notifyInitialCollectorImportComplete(): void {
    this.initialCollectorImportComplete = true;
  }

  isInitialCollectorImportComplete(): boolean {
    return this.initialCollectorImportComplete;
  }

  waitForDashboardReadinessBeforeCloudSocket(): Promise<void> {
    return this.raceWithFailOpen(
      () =>
        Promise.all([
          this.whenInitialDashboardDataServed(),
          this.whenInitialRendererLiveDbIdle(),
        ]).then(() => undefined),
      CLOUD_SOCKET_DASHBOARD_READY_FAIL_OPEN_MS,
      () => this.initialDashboardDataServed && this.initialRendererLiveDbIdle,
      () =>
        this.log.warn(
          "cloud-socket",
          `Starting cloud socket after ${CLOUD_SOCKET_DASHBOARD_READY_FAIL_OPEN_MS}ms dashboard readiness timeout`
        )
    );
  }

  whenInitialRendererMounted(): Promise<void> {
    if (this.initialRendererMounted) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      this.initialRendererMountedResolvers.add(resolve);
    });
  }

  notifyRendererMounted(): void {
    if (this.initialRendererMounted) {
      return;
    }

    this.initialRendererMounted = true;
    this.log.info("startup", "Renderer app mounted");
    for (const resolve of this.initialRendererMountedResolvers) {
      resolve();
    }
    this.initialRendererMountedResolvers.clear();
  }

  resetRendererMounted(): void {
    this.initialRendererMounted = false;
    this.initialRendererMountedResolvers.clear();
  }

  async waitForInitialWindowRevealReadiness(): Promise<WindowRevealReason> {
    if (this.initialRendererMounted) {
      return WindowRevealReason.AppMounted;
    }

    const result = await Promise.race([
      this.whenInitialRendererMounted().then(() => "ready" as const),
      delay(INITIAL_WINDOW_REVEAL_FAIL_OPEN_MS).then(() => "timeout" as const),
    ]);
    if (result === "ready" || this.initialRendererMounted) {
      return WindowRevealReason.AppMounted;
    }

    this.log.warn(
      "startup",
      `Revealing desktop window after ${INITIAL_WINDOW_REVEAL_FAIL_OPEN_MS}ms renderer mount timeout`
    );
    return WindowRevealReason.MountFailOpen;
  }

  private async raceWithFailOpen(
    whenReady: () => Promise<void>,
    failOpenMs: number,
    isReady: () => boolean,
    onTimeout: () => void
  ): Promise<void> {
    if (isReady()) {
      return;
    }

    const result = await Promise.race([
      whenReady().then(() => "ready" as const),
      delay(failOpenMs).then(() => "timeout" as const),
    ]);
    if (result === "timeout" && !isReady()) {
      onTimeout();
    }
  }
}

export type RendererReadinessGatesLog = {
  info: (scope: string, message: string) => void;
  warn: (scope: string, message: string) => void;
};
