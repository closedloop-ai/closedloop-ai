import path from "node:path";
import {
  DESKTOP_AGENT_COACHING_PACKS_FEATURE_FLAG_KEY,
  DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY,
  type FlagKey,
} from "../../shared/feature-flags.js";
import {
  getActiveCoachingPack,
  resolveBundledCoachingPacksDir,
  seedBundledCoachingPacks,
} from "../agent-monitor/agent-coaching-packs.js";
import { isDesktopMainFeatureFlagEnabled } from "../auth/desktop-feature-flag-assignment.js";
import { gatewayLog } from "../logging/gateway-logger.js";

export type CoachingPackController = {
  packsDir: () => string;
  isTipsEnabled: () => boolean;
  isPacksEnabled: () => boolean;
  getActivePackSeeded: () => ReturnType<typeof getActiveCoachingPack>;
};

export function createCoachingPackController(deps: {
  getFlag: (key: FlagKey) => boolean;
  getUserDataDir: () => string;
}): CoachingPackController {
  let seeded = false;

  const packsDir = (): string =>
    path.join(deps.getUserDataDir(), "coaching-packs");

  const isTipsEnabled = (): boolean =>
    isDesktopMainFeatureFlagEnabled(
      DESKTOP_AGENT_COACHING_TIPS_FEATURE_FLAG_KEY
    );

  const isPacksEnabled = (): boolean =>
    isTipsEnabled() &&
    deps.getFlag(DESKTOP_AGENT_COACHING_PACKS_FEATURE_FLAG_KEY);

  const getActivePackSeeded = (): ReturnType<typeof getActiveCoachingPack> => {
    const dir = packsDir();
    if (!seeded) {
      try {
        seedBundledCoachingPacks(dir, resolveBundledCoachingPacksDir());
      } catch (error) {
        gatewayLog.warn(
          "agent-coaching",
          `coaching pack seeding failed: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
      }
      seeded = true;
    }
    return getActiveCoachingPack(dir);
  };

  return {
    packsDir,
    isTipsEnabled,
    isPacksEnabled,
    getActivePackSeeded,
  };
}
