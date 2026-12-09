import type { DesktopPrisma } from "../database/prisma-client.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import {
  discoverInstalledPlugins,
  projectPacksToComponents,
} from "./component-scanner.js";
import { collectDefinitionContentFromDefaults } from "./definition-content-collector.js";
import { discoverMcpServersFromDefaults } from "./mcp-discovery.js";

export async function runPackScanPostSteps(
  prisma: DesktopPrisma,
  opts: { skipDefinitionContent?: boolean } = {}
): Promise<void> {
  if (!opts.skipDefinitionContent) {
    try {
      await collectDefinitionContentFromDefaults(prisma);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      gatewayLog.warn(
        "pack-scan-post-steps",
        `definition content collection failed: ${msg}`
      );
    }
  }
  try {
    await discoverInstalledPlugins(prisma);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    gatewayLog.warn(
      "pack-scan-post-steps",
      `installed-plugin discovery failed: ${msg}`
    );
  }
  try {
    await discoverMcpServersFromDefaults(prisma);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    gatewayLog.warn(
      "pack-scan-post-steps",
      `mcp server discovery failed: ${msg}`
    );
  }
  await projectPluginInventory(prisma);
}

export async function projectPluginInventory(
  prisma: DesktopPrisma
): Promise<void> {
  try {
    await projectPacksToComponents(prisma);
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    gatewayLog.warn(
      "pack-scan-post-steps",
      `plugin projection / pack_id backfill failed: ${msg}`
    );
  }
}
