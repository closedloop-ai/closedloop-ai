import { CostReconciliationIpcChannel } from "../../shared/cost-reconciliation-ipc-channel.js";
import type { ClaudeCodeAnalyticsService } from "../cost/claude-code-analytics-service.js";
import type { CostReconciliationService } from "../cost/cost-reconciliation-service.js";
import type { ReconciliationQuery } from "../cost/reconciliation-store.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseReconciliationQuery(
  value: unknown
): ReconciliationQuery | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  const query: ReconciliationQuery = {};
  if (typeof record.from === "string" && ISO_DAY_RE.test(record.from)) {
    query.from = record.from;
  }
  if (typeof record.to === "string" && ISO_DAY_RE.test(record.to)) {
    query.to = record.to;
  }
  if (record.vendor === "anthropic" || record.vendor === "openai") {
    query.vendor = record.vendor;
  }
  return Object.keys(query).length > 0 ? query : undefined;
}

function parseClaudeCodeAnalyticsQuery(
  value: unknown
): { windowDays?: number } | undefined {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const record = value as Record<string, unknown>;
  if (
    typeof record.windowDays === "number" &&
    Number.isFinite(record.windowDays)
  ) {
    return { windowDays: record.windowDays };
  }
  return undefined;
}

type IpcMainLike = {
  handle: (
    channel: CostReconciliationIpcChannel,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

type CostReconciliationIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  costReconciliation: CostReconciliationService;
  claudeCodeAnalytics: ClaudeCodeAnalyticsService;
};

export function registerCostReconciliationIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: CostReconciliationIpcDeps
): void {
  ipcMainLike.handle(
    CostReconciliationIpcChannel.RunCostReconciliation,
    (event) => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      return deps.costReconciliation.runReconciliationNow();
    }
  );
  ipcMainLike.handle(
    CostReconciliationIpcChannel.ListCostReconciliation,
    (_event, query) =>
      deps.costReconciliation.listRows(parseReconciliationQuery(query))
  );
  ipcMainLike.handle(
    CostReconciliationIpcChannel.GetClaudeCodeAnalytics,
    (_event, query) =>
      deps.claudeCodeAnalytics.fetchAnalytics(
        parseClaudeCodeAnalyticsQuery(query)
      )
  );
}
