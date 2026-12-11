import type { Stats } from "node:fs";
import type { NormalizedSession } from "./types.js";

export function fileCreatedAtFromStats(
  stats: Pick<Stats, "birthtimeMs">
): number | undefined {
  const { birthtimeMs } = stats;
  if (!Number.isFinite(birthtimeMs) || birthtimeMs <= 0) {
    return;
  }
  return birthtimeMs;
}

export function stampFileCreatedAt(
  session: NormalizedSession,
  stats: Pick<Stats, "birthtimeMs"> | undefined
): void {
  const fileCreatedAt = stats && fileCreatedAtFromStats(stats);
  if (fileCreatedAt !== undefined) {
    session.fileCreatedAt = fileCreatedAt;
  }
}
