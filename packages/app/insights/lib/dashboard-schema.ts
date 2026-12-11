import { protoSafeRecord } from "@repo/lib/security/proto-safe-record";
import { z } from "zod";

export type GridPosition = z.infer<typeof gridPositionSchema>;
export type DashboardTileSettings = {
  comparisonOverlay?: boolean;
};

export type SharedDashboard = {
  tiles: string[];
  layout: Record<string, GridPosition>;
  settings: Record<string, DashboardTileSettings>;
};

export const gridPositionSchema = z.object({
  x: z.number(),
  y: z.number(),
  w: z.number().int().min(1),
  h: z.number().int().min(1),
});

export const tileSettingsSchema = z.object({
  comparisonOverlay: z.boolean().optional(),
});

export const gridLayoutSchema = protoSafeRecord(
  z.string(),
  gridPositionSchema.optional().catch(undefined)
).transform(dropUndefinedEntries);

function dropUndefinedEntries<T>(
  record: Record<string, T | undefined>
): Record<string, T> {
  const kept: [string, T][] = [];
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) {
      kept.push([key, value]);
    }
  }
  return Object.fromEntries(kept);
}
