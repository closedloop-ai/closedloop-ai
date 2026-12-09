import type { ActivityBucket } from "../agent-sync/agent-session-sync-contract.js";

type ActivityBucketModelCosts = ActivityBucket["byModel"][string];

function roundCostNumber(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

export function createActivityBucket({
  binEndMs,
  binStartMs,
  label,
}: {
  binEndMs: number;
  binStartMs: number;
  label: string;
}): ActivityBucket {
  return {
    label,
    cIn: 0,
    cOut: 0,
    cCache: 0,
    total: 0,
    toolStart: 0,
    tl0: null,
    byModel: createModelCostMap(),
    binStartMs,
    binEndMs,
  };
}

export function roundActivityBucket(bucket: ActivityBucket): ActivityBucket {
  const byModel = Object.fromEntries(
    Object.entries(bucket.byModel).map(([model, costs]) => [
      model,
      {
        cIn: roundCostNumber(costs.cIn),
        cOut: roundCostNumber(costs.cOut),
        cCache: roundCostNumber(costs.cCache),
      },
    ])
  );
  return {
    ...bucket,
    cIn: roundCostNumber(bucket.cIn),
    cOut: roundCostNumber(bucket.cOut),
    cCache: roundCostNumber(bucket.cCache),
    byModel,
  };
}

export function addActivityBucketModelCost(
  bucket: ActivityBucket,
  model: string,
  costs: ActivityBucketModelCosts
): void {
  const entry = ensureModelCosts(bucket.byModel, model);
  entry.cIn += costs.cIn;
  entry.cOut += costs.cOut;
  entry.cCache += costs.cCache;
}

function createModelCostMap(): ActivityBucket["byModel"] {
  return Object.create(null);
}

function ensureModelCosts(
  byModel: ActivityBucket["byModel"],
  model: string
): ActivityBucketModelCosts {
  if (Object.hasOwn(byModel, model)) {
    return byModel[model];
  }
  const created: ActivityBucketModelCosts = { cIn: 0, cOut: 0, cCache: 0 };
  Object.defineProperty(byModel, model, {
    configurable: true,
    enumerable: true,
    value: created,
    writable: true,
  });
  return created;
}
