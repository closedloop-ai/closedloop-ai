import { normalizeComponentKey } from "@repo/api/src/types/agent-component-analytics";
import type { BrowserWindow } from "electron";
import { ipcMain } from "electron";
import {
  AGENT_COMPONENT_INSTALL_INSPECT_CHANNEL,
  AGENT_COMPONENT_INSTALL_WRITE_CHANNEL,
} from "../../shared/agent-component-install-contract.js";
import { DesktopRendererEventChannel } from "../../shared/desktop-renderer-event-channel.js";
import type { WithDb } from "../dashboard/agent-dashboard-ipc-handler-wrappers.js";
import type { InvokeStoreOp } from "../dashboard/agent-dashboard-runtime-options.js";
import type { DbHostAgentDatabase } from "../database/sqlite.js";
import { sendToRendererWindow } from "../ipc/renderer-ipc.js";
import type { DefinitionRootsResolution } from "../packs/definition-discovery.js";
import {
  createInstallOperation,
  type InstallOperation,
} from "./install-operation.js";
import type { RecordedInstall } from "./install-targets.js";

type InstallIpcDeps = {
  withDb: WithDb;
  invokeStoreOp: InvokeStoreOp;
  getWindow: () => BrowserWindow | null;
  log?: (message: string) => void;
};

export function registerAgentComponentInstallIpcHandlers(
  deps: InstallIpcDeps
): void {
  let database: DbHostAgentDatabase | null = null;
  const operation: InstallOperation = createInstallOperation({
    resolveRoots: async () =>
      (
        (await deps.invokeStoreOp(
          "packScanner.definitionRoots"
        )) as DefinitionRootsResolution
      ).scanRoots,
    readRecorded: (kind, componentKey) =>
      database
        ? readRecordedInstalls(database, kind, componentKey)
        : Promise.resolve([]),
    requestRescan: () => {
      deps
        .invokeStoreOp("packScanner.run")
        .then(() =>
          sendToRendererWindow(
            deps.getWindow(),
            DesktopRendererEventChannel.DbChanged,
            {}
          )
        )
        .catch((error: unknown) =>
          deps.log?.(
            `agent-component install rescan failed: ${error instanceof Error ? error.message : String(error)}`
          )
        );
    },
    log: deps.log,
  });
  const operationFor = (agentDatabase: DbHostAgentDatabase) => {
    database = agentDatabase;
    return operation;
  };

  ipcMain.handle(
    AGENT_COMPONENT_INSTALL_INSPECT_CHANNEL,
    deps.withDb((agentDatabase, raw: unknown) =>
      operationFor(agentDatabase).inspect(raw)
    )
  );
  ipcMain.handle(
    AGENT_COMPONENT_INSTALL_WRITE_CHANNEL,
    deps.withDb((agentDatabase, raw: unknown) =>
      operationFor(agentDatabase).install(raw)
    )
  );
}

async function readRecordedInstalls(
  agentDatabase: DbHostAgentDatabase,
  kind: string,
  componentKey: string
): Promise<RecordedInstall[]> {
  const client = agentDatabase.prisma.client;
  const live = {
    componentKind: kind,
    uninstalledAt: null,
    installPath: { not: null },
  };
  const wanted = normalizeComponentKey(componentKey);
  const storedKeys = await client.agentComponent.findMany({
    where: { ...live, componentKey: { not: null } },
    select: { componentKey: true },
    distinct: ["componentKey"],
  });
  const matchingKeys = storedKeys.flatMap((row) =>
    row.componentKey !== null &&
    normalizeComponentKey(row.componentKey) === wanted
      ? [row.componentKey]
      : []
  );
  return await client.agentComponent.findMany({
    where: {
      ...live,
      OR: [
        { componentKey: { in: [componentKey, ...matchingKeys] } },
        { externalId: componentKey },
      ],
    },
    select: {
      installPath: true,
      scope: true,
      harness: true,
      projectPath: true,
    },
    orderBy: [{ lastSeenAt: "desc" }, { id: "asc" }],
    take: 16,
  });
}
