import { dropOnDbHostLifecycleError } from "../../shared/db-host-fire-and-forget.js";
import type { VendorBilledEntry } from "./admin-billing.js";
import type { AdminKeyStatus, AdminKeyVendor } from "./admin-key-store.js";
import { AnthropicAdminClient } from "./anthropic-admin-client.js";
import { OpenAiAdminClient } from "./openai-admin-client.js";
import type {
  ReconciliationQuery,
  ReconciliationRow,
  ReconciliationStore,
} from "./reconciliation-store.js";
import {
  type DriftNotice,
  type MeteredUsageRow,
  type ReconciliationResult,
  runReconciliation,
} from "./reconciliation-worker.js";

export const INITIAL_RECONCILIATION_DELAY_MS = 5 * 60 * 1000;

export const RECONCILIATION_INTERVAL_MS = 24 * 60 * 60 * 1000;

export type AdminKeyStoreLike = {
  getKey(): string | null;
  getStatus(): AdminKeyStatus;
  setKey(key: string): void;
  clearKey(): void;
};

export type AnthropicCostClient = {
  fetchCostReport(query: {
    startingAt: string;
    endingAt: string;
  }): Promise<VendorBilledEntry[]>;
};

export type OpenAiCostClient = {
  fetchCosts(query: {
    startTime: number;
    endTime: number;
  }): Promise<VendorBilledEntry[]>;
};

export type AdminKeyStatuses = {
  anthropic: AdminKeyStatus;
  openai: AdminKeyStatus;
};

export type VendorRunError = {
  vendor: AdminKeyVendor;
  message: string;
};

export type ReconciliationRunSummary = {
  vendorsReconciled: AdminKeyVendor[];
  vendorsQueried: AdminKeyVendor[];
  rowsWritten: number;
  notices: DriftNotice[];
  errors: VendorRunError[];
  computedAt: string | null;
  skippedBusy: boolean;
};

export type CostReconciliationServiceDeps = {
  anthropicKeyStore: AdminKeyStoreLike;
  openaiKeyStore: AdminKeyStoreLike;
  store: Pick<ReconciliationStore, "upsert" | "list">;
  loadUsageRows: () => MeteredUsageRow[] | Promise<MeteredUsageRow[]>;
  createAnthropicClient?: (apiKey: string) => AnthropicCostClient;
  createOpenAiClient?: (apiKey: string) => OpenAiCostClient;
  now?: () => Date;
  log?: (message: string) => void;
  setInterval?: (
    handler: () => void,
    ms: number
  ) => ReturnType<typeof setInterval>;
  clearInterval?: (handle: ReturnType<typeof setInterval>) => void;
  setTimeout?: (
    handler: () => void,
    ms: number
  ) => ReturnType<typeof setTimeout>;
  clearTimeout?: (handle: ReturnType<typeof setTimeout>) => void;
};

const ALL_VENDORS: readonly AdminKeyVendor[] = ["anthropic", "openai"];

function defaultCreateAnthropicClient(apiKey: string): AnthropicCostClient {
  return new AnthropicAdminClient({ apiKey });
}

function defaultCreateOpenAiClient(apiKey: string): OpenAiCostClient {
  return new OpenAiAdminClient({ apiKey });
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message;
  }
  return typeof err === "string" ? err : "unknown error";
}

export class CostReconciliationService {
  private readonly deps: CostReconciliationServiceDeps;
  private readonly now: () => Date;
  private readonly log: (message: string) => void;
  private readonly createAnthropicClient: (
    apiKey: string
  ) => AnthropicCostClient;
  private readonly createOpenAiClient: (apiKey: string) => OpenAiCostClient;
  private readonly setIntervalFn: NonNullable<
    CostReconciliationServiceDeps["setInterval"]
  >;
  private readonly clearIntervalFn: NonNullable<
    CostReconciliationServiceDeps["clearInterval"]
  >;
  private readonly setTimeoutFn: NonNullable<
    CostReconciliationServiceDeps["setTimeout"]
  >;
  private readonly clearTimeoutFn: NonNullable<
    CostReconciliationServiceDeps["clearTimeout"]
  >;

  private running = false;
  private intervalHandle: ReturnType<typeof setInterval> | null = null;
  private initialHandle: ReturnType<typeof setTimeout> | null = null;

  constructor(deps: CostReconciliationServiceDeps) {
    this.deps = deps;
    this.now = deps.now ?? (() => new Date());
    this.log = deps.log ?? (() => {});
    this.createAnthropicClient =
      deps.createAnthropicClient ?? defaultCreateAnthropicClient;
    this.createOpenAiClient =
      deps.createOpenAiClient ?? defaultCreateOpenAiClient;
    this.setIntervalFn = deps.setInterval ?? ((h, ms) => setInterval(h, ms));
    this.clearIntervalFn = deps.clearInterval ?? ((h) => clearInterval(h));
    this.setTimeoutFn = deps.setTimeout ?? ((h, ms) => setTimeout(h, ms));
    this.clearTimeoutFn = deps.clearTimeout ?? ((h) => clearTimeout(h));
  }

  getAdminKeyStatuses(): AdminKeyStatuses {
    return {
      anthropic: this.deps.anthropicKeyStore.getStatus(),
      openai: this.deps.openaiKeyStore.getStatus(),
    };
  }

  setAdminKey(vendor: AdminKeyVendor, key: string): AdminKeyStatuses {
    this.storeFor(vendor).setKey(key);
    return this.getAdminKeyStatuses();
  }

  clearAdminKey(vendor: AdminKeyVendor): AdminKeyStatuses {
    this.storeFor(vendor).clearKey();
    return this.getAdminKeyStatuses();
  }

  listRows(query?: ReconciliationQuery): ReconciliationRow[] {
    return this.deps.store.list(query);
  }

  async runReconciliationNow(): Promise<ReconciliationRunSummary> {
    if (this.running) {
      return {
        vendorsReconciled: [],
        vendorsQueried: [],
        rowsWritten: 0,
        notices: [],
        errors: [],
        computedAt: null,
        skippedBusy: true,
      };
    }
    this.running = true;
    try {
      return await this.runInternal();
    } finally {
      this.running = false;
    }
  }

  start(): void {
    if (this.intervalHandle || this.initialHandle) {
      return;
    }
    this.initialHandle = this.setTimeoutFn(() => {
      this.initialHandle = null;
      this.launchScheduledPass();
    }, INITIAL_RECONCILIATION_DELAY_MS);
    this.intervalHandle = this.setIntervalFn(() => {
      this.launchScheduledPass();
    }, RECONCILIATION_INTERVAL_MS);
  }

  stop(): void {
    if (this.intervalHandle) {
      this.clearIntervalFn(this.intervalHandle);
      this.intervalHandle = null;
    }
    if (this.initialHandle) {
      this.clearTimeoutFn(this.initialHandle);
      this.initialHandle = null;
    }
  }

  private launchScheduledPass(): void {
    dropOnDbHostLifecycleError(this.runScheduled(), {
      label: "cost reconciliation pass",
      log: this.log,
    });
  }

  private async runScheduled(): Promise<void> {
    if (this.vendorsWithKeys().length === 0) {
      return;
    }
    const summary = await this.runReconciliationNow();
    if (summary.notices.length > 0) {
      this.log(
        `cost reconciliation: ${summary.notices.length} drift notice(s) over threshold`
      );
    }
    for (const error of summary.errors) {
      this.log(`cost reconciliation error (${error.vendor}): ${error.message}`);
    }
  }

  private async runInternal(): Promise<ReconciliationRunSummary> {
    const vendors = this.vendorsWithKeys();
    if (vendors.length === 0) {
      return {
        vendorsReconciled: [],
        vendorsQueried: [],
        rowsWritten: 0,
        notices: [],
        errors: [],
        computedAt: null,
        skippedBusy: false,
      };
    }

    const usageRows = await this.deps.loadUsageRows();
    const loadUsageRows = (): MeteredUsageRow[] => usageRows;

    let rowsWritten = 0;
    const notices: DriftNotice[] = [];
    const errors: VendorRunError[] = [];
    const vendorsReconciled: AdminKeyVendor[] = [];
    const vendorsQueried: AdminKeyVendor[] = [];

    for (const vendor of vendors) {
      try {
        const result = await this.reconcileVendor(vendor, loadUsageRows);
        rowsWritten += result.rowsWritten;
        notices.push(...result.notices);
        vendorsReconciled.push(vendor);
        if (result.queriedVendors.includes(vendor)) {
          vendorsQueried.push(vendor);
        }
      } catch (err) {
        errors.push({ vendor, message: errorMessage(err) });
        this.log(
          `cost reconciliation failed for ${vendor}: ${errorMessage(err)}`
        );
      }
    }

    return {
      vendorsReconciled,
      vendorsQueried,
      rowsWritten,
      notices,
      errors,
      computedAt: this.now().toISOString(),
      skippedBusy: false,
    };
  }

  private async reconcileVendor(
    vendor: AdminKeyVendor,
    loadUsageRows: () => MeteredUsageRow[]
  ): Promise<ReconciliationResult> {
    const apiKey = this.storeFor(vendor).getKey();
    if (!apiKey) {
      return { rowsWritten: 0, notices: [], queriedVendors: [] };
    }
    if (vendor === "anthropic") {
      const client = this.createAnthropicClient(apiKey);
      return runReconciliation({
        loadUsageRows,
        fetchAnthropicBilled: (query) => client.fetchCostReport(query),
        store: this.deps.store,
        now: this.now,
      });
    }
    const client = this.createOpenAiClient(apiKey);
    return runReconciliation({
      loadUsageRows,
      fetchOpenAiBilled: (query) => client.fetchCosts(query),
      store: this.deps.store,
      now: this.now,
    });
  }

  private vendorsWithKeys(): AdminKeyVendor[] {
    return ALL_VENDORS.filter(
      (vendor) => this.storeFor(vendor).getKey() !== null
    );
  }

  private storeFor(vendor: AdminKeyVendor): AdminKeyStoreLike {
    return vendor === "anthropic"
      ? this.deps.anthropicKeyStore
      : this.deps.openaiKeyStore;
  }
}
