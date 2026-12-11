import {
  createStatuslineReader,
  type StatuslineReader,
} from "./statusline-reader.js";
import { createUsageApiService } from "./usage-api-runtime.js";
import type { UsageApiService } from "./usage-api-service.js";

export type StatuslineCaptureModule = {
  statuslineSnapshotPath: () => string;
  syncStatuslineCaptureOnBoot: () => void;
};

export type SessionLimitsBootDeps = {
  isGoldenMode: () => boolean;
  isUsageCaptureEnabled: () => boolean;
  loadStatuslineCaptureModule?: () => Promise<StatuslineCaptureModule>;
  createStatuslineReaderFn?: typeof createStatuslineReader;
  createUsageApiServiceFn?: typeof createUsageApiService;
};

export class SessionLimitsBoot {
  readonly #deps: SessionLimitsBootDeps;
  #statuslineReader: StatuslineReader | null = null;
  #usageApiService: UsageApiService | null = null;

  constructor(deps: SessionLimitsBootDeps) {
    this.#deps = deps;
  }

  start(): Promise<void> {
    if (this.#deps.isGoldenMode()) {
      return Promise.resolve();
    }
    this.#startUsageProducer();
    return this.#startStatuslineProducers();
  }

  #startUsageProducer(): void {
    try {
      const makeUsage =
        this.#deps.createUsageApiServiceFn ?? createUsageApiService;
      this.#usageApiService ??= makeUsage({
        isEnabled: this.#deps.isUsageCaptureEnabled,
      });
      this.#usageApiService.start();
    } catch {}
  }

  async #startStatuslineProducers(): Promise<void> {
    let mod: StatuslineCaptureModule;
    try {
      const load: () => Promise<StatuslineCaptureModule> =
        this.#deps.loadStatuslineCaptureModule ??
        (() => import("./statusline-capture-install.js"));
      mod = await load();
    } catch {
      return;
    }
    try {
      mod.syncStatuslineCaptureOnBoot();
    } catch {}
    try {
      const makeReader =
        this.#deps.createStatuslineReaderFn ?? createStatuslineReader;
      this.#statuslineReader ??= makeReader({
        snapshotPath: mod.statuslineSnapshotPath,
      });
      this.#statuslineReader.start();
    } catch {}
  }

  stop(): void {
    this.#statuslineReader?.stop();
    this.#usageApiService?.dispose();
  }
}
