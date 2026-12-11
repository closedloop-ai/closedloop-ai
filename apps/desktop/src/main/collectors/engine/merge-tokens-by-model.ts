import type { NormalizedTokenCounts } from "../types.js";

export function mergeTokensByModel(
  target: Record<string, NormalizedTokenCounts>,
  source: Record<string, NormalizedTokenCounts>
): void {
  for (const [model, counts] of Object.entries(source)) {
    const existing = Object.hasOwn(target, model) ? target[model] : undefined;
    Object.defineProperty(target, model, {
      configurable: true,
      enumerable: true,
      writable: true,
      value: {
        input: (existing?.input ?? 0) + counts.input,
        output: (existing?.output ?? 0) + counts.output,
        cacheRead: (existing?.cacheRead ?? 0) + counts.cacheRead,
        cacheWrite: (existing?.cacheWrite ?? 0) + counts.cacheWrite,
        ...(existing?.inferred || counts.inferred ? { inferred: true } : {}),
      },
    });
  }
}
