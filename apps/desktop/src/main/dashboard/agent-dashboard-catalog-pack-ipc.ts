import { ipcMain, shell } from "electron";
import { AgentDashboardDbIpcChannel } from "../../shared/agent-dashboard-db-ipc-channel.js";
import type {
  SkillInvocation,
  SkillWithInvocations,
} from "../../shared/agent-db-contract.js";
import {
  MAX_DASHBOARD_PULL_REQUEST_PAGE_LIMIT,
  MAX_SESSION_PAGE_LIMIT,
} from "../database/db-constants.js";
import { coerceDashboardListWindow } from "../database/db-helpers.js";
import {
  PackStoreReadOp,
  type PackStoreReadResult,
} from "../packs/pack-store.js";
import {
  getPrStats,
  listPrSessions,
  listPullRequests,
} from "../pull-requests/pr-store.js";
import { isAllowedExternalUrl } from "../settings/external-url-allowlist.js";
import { coerceDashboardWindowRequest } from "./agent-dashboard-ipc-coercion.js";
import type {
  WithDb,
  WithPrisma,
} from "./agent-dashboard-ipc-handler-wrappers.js";
import type { InvokeStoreOp } from "./agent-dashboard-runtime-options.js";

export function registerCatalogAndPackIpcHandlers(deps: {
  withDb: WithDb;
  withPrisma: WithPrisma;
  invokeStoreOp: InvokeStoreOp;
}): void {
  const { withDb, withPrisma, invokeStoreOp } = deps;

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetAllSkills,
    withDb(
      (): Promise<SkillWithInvocations[]> =>
        readPackStore(invokeStoreOp, PackStoreReadOp.ListSkills)
    )
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetSkillInvocations,
    withDb((_agentDatabase, name: unknown): Promise<SkillInvocation[]> => {
      if (typeof name !== "string") {
        return Promise.resolve([]);
      }
      return readPackStore(
        invokeStoreOp,
        PackStoreReadOp.ListSkillInvocations,
        [name]
      );
    })
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetPrStats,
    withPrisma((prisma) => getPrStats(prisma))
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetPrSessions,
    withPrisma((prisma, opts?: unknown) => {
      const window = coerceDashboardListWindow(
        coerceDashboardWindowRequest(opts),
        MAX_SESSION_PAGE_LIMIT
      );
      return listPrSessions(prisma, {
        limit: window.limit,
        offset: window.offset,
      });
    })
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.GetPrList,
    withPrisma((prisma, opts?: unknown) => {
      const o =
        typeof opts === "object" && opts !== null
          ? (opts as Record<string, unknown>)
          : {};
      const window = coerceDashboardListWindow(
        coerceDashboardWindowRequest(opts),
        MAX_DASHBOARD_PULL_REQUEST_PAGE_LIMIT
      );
      return listPullRequests(prisma, {
        sessionId: typeof o.sessionId === "string" ? o.sessionId : undefined,
        repo: typeof o.repo === "string" ? o.repo : undefined,
        limit: window.limit,
        offset: window.offset,
      });
    })
  );

  ipcMain.handle(
    AgentDashboardDbIpcChannel.OpenPr,
    withPrisma(async (prisma, id: unknown) => {
      if (typeof id !== "string") {
        return;
      }
      const prs = await listPullRequests(prisma);
      const pr = prs.find((p) => p.id === id);
      const prUrl = pr?.prUrl;
      if (typeof prUrl === "string" && isAllowedExternalUrl(prUrl)) {
        // biome-ignore lint/complexity/noVoid: ISS-4771 moved this statement out of a file where `noVoid` is disabled; `void` is what satisfies noFloatingPromises here, and attaching a `.catch` instead would silently swallow a rejection the pre-extraction code let surface.
        void shell.openExternal(prUrl);
      }
    })
  );
}

function readPackStore<K extends PackStoreReadOp>(
  invokeStoreOp: InvokeStoreOp,
  op: K,
  args?: unknown[]
): Promise<PackStoreReadResult[K]> {
  return invokeStoreOp(op, args) as Promise<PackStoreReadResult[K]>;
}
