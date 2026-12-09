import { canStoreAuthoritativeCostUsd } from "@repo/api/src/constants";
import type { Prisma } from "@repo/database";

export function readStoredAuthoritativeCostUsd(
  storedCostUsd: Prisma.Decimal | null | undefined
): number | null {
  if (storedCostUsd == null) {
    return null;
  }
  const stored = storedCostUsd.toNumber();
  return canStoreAuthoritativeCostUsd(stored) ? stored : null;
}
