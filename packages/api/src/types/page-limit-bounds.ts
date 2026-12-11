export type PageLimitBounds = {
  defaultLimit: number;
  maxLimit: number;
};

export function clampPageLimit(
  raw: number | undefined,
  bounds: PageLimitBounds
): number {
  if (raw === undefined || !Number.isFinite(raw)) {
    return bounds.defaultLimit;
  }
  return Math.min(Math.max(1, Math.floor(raw)), bounds.maxLimit);
}
