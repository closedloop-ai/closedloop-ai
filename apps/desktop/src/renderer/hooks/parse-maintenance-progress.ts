import { z } from "zod";
import {
  isCountablePopulation,
  MaintenancePhase,
  type MaintenanceProgressPayload,
  type MaintenanceProgressWireKey,
} from "../../shared/maintenance-progress-contract";

export type MaintenanceProgress = MaintenanceProgressPayload;

const populationTotal = z.number().int().positive().safe();
const populationProcessed = z.number().int().nonnegative().safe();

const maintenanceShape = {
  active: z.boolean(),
  phase: z.union([z.enum(MaintenancePhase), z.null()]).catch(null),
  processed: populationProcessed.optional().catch(undefined),
  total: populationTotal.optional().catch(undefined),
} satisfies Record<MaintenanceProgressWireKey, z.ZodTypeAny>;

const maintenanceSchema = z.object(maintenanceShape);

export function parseMaintenanceProgress(
  maintenance: unknown
): MaintenanceProgress | null {
  const parsed = maintenanceSchema.safeParse(maintenance);
  if (!parsed.success) {
    return null;
  }
  const { active, phase, processed, total } = parsed.data;
  if (!active) {
    return { active: false, phase: null };
  }
  if (phase !== MaintenancePhase.Rebuild) {
    return { active: true, phase };
  }
  if (
    processed === undefined ||
    total === undefined ||
    !isCountablePopulation(processed, total)
  ) {
    return { active: true, phase };
  }
  return { active: true, phase, processed, total };
}
