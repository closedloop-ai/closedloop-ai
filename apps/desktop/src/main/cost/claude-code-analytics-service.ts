import type { AdminKeyStatus } from "./admin-key-store.js";
import {
  ClaudeCodeAnalyticsClient,
  type ClaudeCodeUsageRecord,
} from "./claude-code-analytics-client.js";

export type AnthropicKeyReader = {
  getKey(): string | null;
  getStatus(): AdminKeyStatus;
};

export type ClaudeCodeAnalyticsClientLike = {
  fetchUsage(query: {
    startDay: string;
    endDay: string;
  }): Promise<ClaudeCodeUsageRecord[]>;
};

export const DEFAULT_ANALYTICS_WINDOW_DAYS = 7;
export const MAX_ANALYTICS_WINDOW_DAYS = 92;

export type ClaudeCodeAnalyticsResult = {
  available: boolean;
  records: ClaudeCodeUsageRecord[];
  window: { startDay: string; endDay: string } | null;
  error: string | null;
  computedAt: string | null;
};

export type ClaudeCodeAnalyticsQueryInput = {
  windowDays?: number;
};

export type ClaudeCodeAnalyticsServiceDeps = {
  anthropicKeyStore: AnthropicKeyReader;
  createClient?: (apiKey: string) => ClaudeCodeAnalyticsClientLike;
  now?: () => Date;
  log?: (message: string) => void;
};

function defaultCreateClient(apiKey: string): ClaudeCodeAnalyticsClientLike {
  return new ClaudeCodeAnalyticsClient({ apiKey });
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) {
    return err.message;
  }
  return typeof err === "string" ? err : "unknown error";
}

function utcDay(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function clampWindowDays(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return DEFAULT_ANALYTICS_WINDOW_DAYS;
  }
  const days = Math.trunc(value);
  if (days < 1) {
    return 1;
  }
  if (days > MAX_ANALYTICS_WINDOW_DAYS) {
    return MAX_ANALYTICS_WINDOW_DAYS;
  }
  return days;
}

export class ClaudeCodeAnalyticsService {
  private readonly keyStore: AnthropicKeyReader;
  private readonly createClient: (
    apiKey: string
  ) => ClaudeCodeAnalyticsClientLike;
  private readonly now: () => Date;
  private readonly log: (message: string) => void;

  constructor(deps: ClaudeCodeAnalyticsServiceDeps) {
    this.keyStore = deps.anthropicKeyStore;
    this.createClient = deps.createClient ?? defaultCreateClient;
    this.now = deps.now ?? (() => new Date());
    this.log = deps.log ?? (() => {});
  }

  getKeyStatus(): AdminKeyStatus {
    return this.keyStore.getStatus();
  }

  async fetchAnalytics(
    input?: ClaudeCodeAnalyticsQueryInput
  ): Promise<ClaudeCodeAnalyticsResult> {
    if (!this.keyStore.getStatus().hasKey) {
      return {
        available: false,
        records: [],
        window: null,
        error: null,
        computedAt: null,
      };
    }
    const apiKey = this.keyStore.getKey();
    if (!apiKey) {
      return {
        available: false,
        records: [],
        window: null,
        error: null,
        computedAt: null,
      };
    }

    const windowDays = clampWindowDays(input?.windowDays);
    const today = this.now();
    const endDay = utcDay(today);
    const startDay = utcDay(
      new Date(today.getTime() - (windowDays - 1) * 86_400_000)
    );
    const window = { startDay, endDay };

    try {
      const client = this.createClient(apiKey);
      const records = await client.fetchUsage(window);
      return {
        available: true,
        records,
        window,
        error: null,
        computedAt: this.now().toISOString(),
      };
    } catch (err) {
      const message = errorMessage(err);
      this.log(`claude code analytics fetch failed: ${message}`);
      return {
        available: true,
        records: [],
        window,
        error: message,
        computedAt: this.now().toISOString(),
      };
    }
  }
}
