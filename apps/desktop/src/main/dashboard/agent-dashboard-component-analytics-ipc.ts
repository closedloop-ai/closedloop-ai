import { MAX_VERSION_USAGE_ENTRIES } from "@repo/api/src/types/agent-component-version-usage";
import { ipcMain } from "electron";
import { AgentDashboardDbIpcChannel } from "../../shared/agent-dashboard-db-ipc-channel.js";
import { SHARED_AGENT_COMPONENTS_IPC_CHANNELS } from "../../shared/shared-agent-components-contract.js";
import {
  agentComponentsPageDataLocal,
  parseAgentComponentPageDataRequest,
} from "./agent-components-page-data-local.js";
import {
  coerceFingerprint,
  coerceWindowDays,
} from "./agent-dashboard-ipc-coercion.js";
import type {
  WithDb,
  WithPrisma,
} from "./agent-dashboard-ipc-handler-wrappers.js";
import type { AgentDashboardDesignSystemRuntimeOptions } from "./agent-dashboard-runtime-options.js";
import { queryAgentComponentFrequencyLocal } from "./component-session-scope.js";
import { readAgentComponentVersionUsageLocal } from "./local-version-usage-read.js";
import {
  queryComponentModelTrend,
  queryIsSkillLoaded,
  querySubagentFrequency,
} from "./optimization-analytics-queries.js";
import {
  coerceAgentComponentFilters,
  getAgentComponentDetailLocal,
  listAgentComponentsLocal,
} from "./shared-agent-components-api.js";

export function registerComponentAnalyticsIpcHandlers(deps: {
  withDb: WithDb;
  withPrisma: WithPrisma;
  options: AgentDashboardDesignSystemRuntimeOptions;
}): void {
  const { withDb, withPrisma, options } = deps;
  ipcMain.handle(
    SHARED_AGENT_COMPONENTS_IPC_CHANNELS.frequency,
    withPrisma((prisma, slug: unknown, days?: unknown) => {
      if (typeof slug !== "string" || !slug || slug.length > 4096) {
        throw new Error("Invalid component identity");
      }
      return queryAgentComponentFrequencyLocal(
        prisma,
        slug,
        coerceWindowDays(days)
      );
    })
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetComponentModelTrend,
    withPrisma(
      (
        prisma,
        componentKind: unknown,
        componentKey: unknown,
        modelFilter?: unknown,
        days?: unknown,
        fingerprint?: unknown
      ) => {
        if (
          typeof componentKind !== "string" ||
          typeof componentKey !== "string"
        ) {
          return {
            componentKind: "",
            componentKey: "",
            windowDays: 0,
            points: [],
          };
        }
        const windowDays = coerceWindowDays(days);
        const modelArg =
          typeof modelFilter === "string" && modelFilter.length > 0
            ? modelFilter
            : null;
        return queryComponentModelTrend(
          prisma,
          componentKind,
          componentKey,
          modelArg,
          windowDays,
          coerceFingerprint(fingerprint)
        );
      }
    )
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetSubagentFrequency,
    withPrisma(
      (prisma, subagentKey: unknown, days?: unknown, fingerprint?: unknown) => {
        if (typeof subagentKey !== "string") {
          return { subagentKey: "", windowDays: 0, points: [] };
        }
        return querySubagentFrequency(
          prisma,
          subagentKey,
          coerceWindowDays(days),
          coerceFingerprint(fingerprint)
        );
      }
    )
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.IsSkillLoaded,
    withPrisma((prisma, skillKey: unknown, fingerprint?: unknown) => {
      if (typeof skillKey !== "string") {
        return {
          skillKey: "",
          existsInInventory: false,
          hasUsage: false,
          totalInvocations: 0,
          lastUsedAt: null,
        };
      }
      return queryIsSkillLoaded(
        prisma,
        skillKey,
        coerceFingerprint(fingerprint)
      );
    })
  );

  ipcMain.handle(
    SHARED_AGENT_COMPONENTS_IPC_CHANNELS.list,
    withDb((agentDatabase, filters: unknown) =>
      listAgentComponentsLocal(
        agentDatabase.prisma,
        coerceAgentComponentFilters(filters),
        options.getComputeTargetId?.() ?? null,
        agentDatabase.syncSource
      )
    )
  );
  ipcMain.handle(
    SHARED_AGENT_COMPONENTS_IPC_CHANNELS.pageData,
    withDb((agentDatabase, request: unknown) =>
      agentComponentsPageDataLocal(
        agentDatabase.prisma,
        parseAgentComponentPageDataRequest(request),
        options.getComputeTargetId?.() ?? null,
        agentDatabase.syncSource
      )
    )
  );
  ipcMain.handle(
    SHARED_AGENT_COMPONENTS_IPC_CHANNELS.versionUsage,
    withDb((agentDatabase, slug: unknown, versionHashes: unknown) => {
      if (typeof slug !== "string" || slug.length === 0) {
        return Promise.resolve(null);
      }
      const hashes = Array.isArray(versionHashes)
        ? versionHashes.filter(
            (value): value is string =>
              typeof value === "string" && value.length > 0
          )
        : [];
      if (hashes.length > MAX_VERSION_USAGE_ENTRIES) {
        return Promise.reject(
          new Error(
            `At most ${MAX_VERSION_USAGE_ENTRIES} versions may be read at once.`
          )
        );
      }
      return readAgentComponentVersionUsageLocal({
        prisma: agentDatabase.prisma,
        slug,
        versionHashes: hashes,
        sessionSource: agentDatabase.syncSource,
      });
    })
  );
  ipcMain.handle(
    SHARED_AGENT_COMPONENTS_IPC_CHANNELS.detail,
    withDb((agentDatabase, slug: unknown) => {
      if (typeof slug !== "string" || slug.length === 0) {
        return null;
      }
      return getAgentComponentDetailLocal(
        agentDatabase.prisma,
        slug,
        options.getComputeTargetId?.() ?? null,
        agentDatabase.syncSource
      );
    })
  );
}
