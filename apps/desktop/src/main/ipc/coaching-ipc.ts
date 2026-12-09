import { CoachingIpcChannel } from "../../shared/coaching-ipc-channel.js";
import type { CoachingPackInfo } from "../../shared/coaching-pack-contract.js";
import {
  generateCoachingTips,
  installCoachingArtifact,
} from "../agent-monitor/agent-coaching-harness.js";
import { installCoachingPack } from "../agent-monitor/agent-coaching-packs.js";
import { gatewayLog } from "../logging/gateway-logger.js";
import { assertTrustedIpcSender } from "./ipc-trusted-sender.js";

type IpcMainLike = {
  handle: (
    channel: CoachingIpcChannel,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ) => void;
};

type CoachingIpcDeps = {
  isTrustedSender: (sender: unknown) => boolean;
  isAgentCoachingTipsEnabled: () => boolean;
  isCoachingPacksEnabled: () => boolean;
  getActiveCoachingPackSeeded: () => CoachingPackInfo | null;
  coachingPacksDir: () => string;
};

export function registerCoachingIpcHandlers(
  ipcMainLike: IpcMainLike,
  deps: CoachingIpcDeps
): void {
  ipcMainLike.handle(CoachingIpcChannel.Generate, async (event, prompt) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    if (!deps.isAgentCoachingTipsEnabled()) {
      gatewayLog.info(
        "agent-coaching",
        "generate skipped because Agent Coaching Tips is disabled"
      );
      return { ok: true, output: "[]" };
    }
    try {
      const result = await generateCoachingTips(prompt as string);
      if (result.ok) {
        gatewayLog.info(
          "agent-coaching",
          `generate output preview: ${result.output.slice(0, 200).replaceAll("\n", " ")}`
        );
      } else {
        gatewayLog.warn(
          "agent-coaching",
          `generate failed (${result.reason}): ${result.message}`
        );
      }
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      gatewayLog.error(
        "agent-coaching",
        `generate threw unexpectedly — ${message}`
      );
      return { ok: false, reason: "spawn_failed", message };
    }
  });
  ipcMainLike.handle(
    CoachingIpcChannel.Install,
    async (event, draft, harness, kind) => {
      assertTrustedIpcSender(deps.isTrustedSender, event);
      if (!deps.isAgentCoachingTipsEnabled()) {
        return {
          ok: false as const,
          reason: "spawn_failed" as const,
          message: "Agent Coaching Tips is disabled.",
        };
      }
      try {
        return await installCoachingArtifact(draft as string, harness, kind);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        gatewayLog.error(
          "agent-coaching",
          `install threw unexpectedly — ${message}`
        );
        return { ok: false as const, reason: "spawn_failed" as const, message };
      }
    }
  );
  ipcMainLike.handle(CoachingIpcChannel.GetPack, () => {
    if (!deps.isCoachingPacksEnabled()) {
      return null;
    }
    return deps.getActiveCoachingPackSeeded();
  });
  ipcMainLike.handle(CoachingIpcChannel.InstallPack, (event, sourceDir) => {
    assertTrustedIpcSender(deps.isTrustedSender, event);
    if (!deps.isCoachingPacksEnabled()) {
      throw new Error("Coaching Packs is disabled.");
    }
    if (typeof sourceDir !== "string" || sourceDir.length === 0) {
      throw new Error("install-pack requires a source directory path.");
    }
    return installCoachingPack(sourceDir, deps.coachingPacksDir());
  });
}
