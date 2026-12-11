import {
  type SkillShadowInventoryRepair,
  skillShadowInventoryRepairSchema,
} from "./skill-shadow-inventory-maintenance.js";

export const SKILL_SHADOW_INVENTORY_REPAIR_OP = "skillShadowInventory.repair";

const NO_REPAIR: SkillShadowInventoryRepair = {
  deletedComponents: 0,
  markedSessions: 0,
};

export type SkillShadowInventoryRepairBoundaryOptions = {
  invokeStoreOp: (name: string, args?: unknown[]) => Promise<unknown>;
  log: (message: string) => void;
};

export async function runSkillShadowInventoryRepairBoundary(
  options: SkillShadowInventoryRepairBoundaryOptions
): Promise<SkillShadowInventoryRepair> {
  const raw = await options
    .invokeStoreOp(SKILL_SHADOW_INVENTORY_REPAIR_OP)
    .catch((e: unknown) => {
      options.log(
        `ISS-5260 inventory repair op failed: ${e instanceof Error ? e.message : String(e)}`
      );
      return null;
    });
  if (raw === null || raw === undefined) {
    return NO_REPAIR;
  }
  const parsed = skillShadowInventoryRepairSchema.safeParse(raw);
  if (!parsed.success) {
    options.log(
      `ISS-5260 inventory repair returned an unrecognized result shape: ${parsed.error.message}`
    );
    return NO_REPAIR;
  }
  return parsed.data;
}
