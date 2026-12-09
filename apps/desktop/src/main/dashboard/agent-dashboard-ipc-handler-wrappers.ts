import type { IpcMainInvokeEvent } from "electron";
import {
  DB_HOST_SHUTTING_DOWN_RESULT,
  type DbHostShuttingDownResult,
} from "../../shared/db-host-shutdown-contract.js";
import { isDbHostShutdownError } from "../../shared/db-host-shutdown-error.js";
import {
  DESKTOP_READ_CANCELLED_RESULT,
  type DesktopReadCancelledResult,
  isReadCancelledError,
} from "../../shared/read-cancellation-contract.js";
import { redriveOnDbHostExit } from "../database/db-host/db-host-exit-redrive.js";
import type { DbHostAgentDatabase } from "../database/sqlite.js";
import type { AgentDashboardDesignSystemRuntimeOptions } from "./agent-dashboard-runtime-options.js";

export type WithDbResult<TResult> =
  | TResult
  | DbHostShuttingDownResult
  | DesktopReadCancelledResult;

export type WithDbOptions = {
  readonly redriveOnHostExit?: boolean;
};

export type WithDb = <TArgs extends unknown[], TResult>(
  handler: (
    agentDatabase: DbHostAgentDatabase,
    ...args: TArgs
  ) => TResult | Promise<TResult>,
  options?: WithDbOptions
) => (
  event: IpcMainInvokeEvent,
  ...args: TArgs
) => Promise<WithDbResult<TResult>>;

export type WithPrisma = <TArgs extends unknown[], TResult>(
  handler: (
    prisma: DbHostAgentDatabase["prisma"],
    ...args: TArgs
  ) => TResult | Promise<TResult>,
  options?: WithDbOptions
) => (
  event: IpcMainInvokeEvent,
  ...args: TArgs
) => Promise<WithDbResult<TResult>>;

export const DB_HOST_EXIT_REDRIVE_READ: WithDbOptions = {
  redriveOnHostExit: true,
};

export type DbIpcHandlerWrappers = {
  withDb: WithDb;
  withPrisma: WithPrisma;
};

type CreateDbIpcHandlerWrappersDeps = {
  getAgentDatabase: () => Promise<DbHostAgentDatabase>;
  options: AgentDashboardDesignSystemRuntimeOptions;
};

export function createDbIpcHandlerWrappers(
  deps: CreateDbIpcHandlerWrappersDeps
): DbIpcHandlerWrappers {
  const { getAgentDatabase, options } = deps;

  let firstDbIpcServed = false;
  const notifyFirstDbIpcServed = (): void => {
    if (firstDbIpcServed) {
      return;
    }
    firstDbIpcServed = true;
    options.onFirstDbIpcServed?.();
  };

  const withDb: WithDb =
    <TArgs extends unknown[], TResult>(
      handler: (
        agentDatabase: DbHostAgentDatabase,
        ...args: TArgs
      ) => TResult | Promise<TResult>,
      handlerOptions?: WithDbOptions
    ) =>
    async (
      event: IpcMainInvokeEvent,
      ...args: TArgs
    ): Promise<WithDbResult<TResult>> => {
      if (!options.isTrustedSender(event.sender)) {
        throw new Error("untrusted sender");
      }
      let result: TResult;
      const runHandler = async (): Promise<TResult> =>
        await handler(await getAgentDatabase(), ...args);
      try {
        result = handlerOptions?.redriveOnHostExit
          ? await redriveOnDbHostExit(runHandler, {
              label: "db ipc read",
              log: (message) => options.log?.("agent-dashboard", message),
            })
          : await runHandler();
      } catch (error) {
        if (isDbHostShutdownError(error)) {
          return DB_HOST_SHUTTING_DOWN_RESULT;
        }
        if (isReadCancelledError(error)) {
          return DESKTOP_READ_CANCELLED_RESULT;
        }
        throw error;
      }
      notifyFirstDbIpcServed();
      options.onRendererDbRead?.();
      return result;
    };

  const withPrisma: WithPrisma = <TArgs extends unknown[], TResult>(
    handler: (
      prisma: DbHostAgentDatabase["prisma"],
      ...args: TArgs
    ) => TResult | Promise<TResult>,
    handlerOptions?: WithDbOptions
  ) =>
    withDb(
      (agentDatabase, ...args: TArgs) => handler(agentDatabase.prisma, ...args),
      handlerOptions
    );

  return { withDb, withPrisma };
}
