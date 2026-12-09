import {
  isMeteredBillingMode,
  isSubscriptionBillingMode,
} from "@repo/api/src/types/billing-mode";
import type { Prisma } from "@repo/database";
import { toNumber } from "@/lib/prisma-number";

export type SessionCostGroupRow = {
  billingMode: string | null;
  _sum: { estimatedCost: Prisma.Decimal | number | null };
};

export type SessionCostSplit = {
  totalEstimatedCost: number;
  subscriptionEstimatedCost: number;
  apiEstimatedCost: number;
  meteredEstimatedCost: number;
  unknownEstimatedCost: number;
};

export const SessionCostLedger = {
  Subscription: "subscription",
  Metered: "metered",
  Unknown: "unknown",
} as const;
export type SessionCostLedger =
  (typeof SessionCostLedger)[keyof typeof SessionCostLedger];

export function splitSessionCost(
  costRows: SessionCostGroupRow[]
): SessionCostSplit {
  let subscriptionEstimatedCost = 0;
  let meteredEstimatedCost = 0;
  let unknownEstimatedCost = 0;
  for (const row of costRows) {
    const estimatedCost = toNumber(row._sum.estimatedCost);
    const ledger = classifyCostRow(row);
    if (ledger === SessionCostLedger.Subscription) {
      subscriptionEstimatedCost += estimatedCost;
    } else if (ledger === SessionCostLedger.Metered) {
      meteredEstimatedCost += estimatedCost;
    } else {
      unknownEstimatedCost += estimatedCost;
    }
  }
  return {
    totalEstimatedCost:
      subscriptionEstimatedCost + meteredEstimatedCost + unknownEstimatedCost,
    subscriptionEstimatedCost,
    apiEstimatedCost: meteredEstimatedCost + unknownEstimatedCost,
    meteredEstimatedCost,
    unknownEstimatedCost,
  };
}

function classifyCostRow(row: SessionCostGroupRow): SessionCostLedger {
  if (isSubscriptionBillingMode(row.billingMode)) {
    return SessionCostLedger.Subscription;
  }
  return isMeteredBillingMode(row.billingMode)
    ? SessionCostLedger.Metered
    : SessionCostLedger.Unknown;
}
