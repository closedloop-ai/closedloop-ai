import { Collection } from "./constants.ts";
import { recipientKey } from "./primitives.ts";
import {
  type AttributionResultV1,
  type AttributionRowV1,
  RequestRowKind,
} from "./result.ts";

type Measured = Extract<
  AttributionRowV1,
  { collection: typeof Collection.DailyTotals }
>["payload"];
type Allocation = Extract<
  AttributionRowV1,
  { collection: typeof Collection.Allocations }
>["payload"];
type RequestRow = Extract<
  AttributionRowV1,
  { collection: typeof Collection.RequestPricing }
>["payload"];
type Request = Extract<RequestRow, { kind: typeof RequestRowKind.Request }>;

export function conservesAttribution({
  manifest,
  rows,
}: AttributionResultV1): boolean {
  const daily = new Balances();
  const requestClasses = new Balances();
  const requestRecipients = new Balances();
  const requests = new Map<string, Request>();
  const pricing: RequestRow[] = [];
  const hasPricing = manifest.collections.includes(Collection.RequestPricing);
  for (const row of rows) {
    switch (row.collection) {
      case Collection.DailyTotals:
        daily.add(measuredKey(row.payload), row.payload.units, 1n);
        break;
      case Collection.Allocations:
        if (!conservesAllocation(row.payload)) {
          return false;
        }
        daily.add(measuredKey(row.payload), row.payload.units, -1n);
        requestRecipients.add(
          allocationKey(row.payload),
          row.payload.units,
          1n
        );
        break;
      case Collection.Reconciliation:
        if (!reconciles(row.payload)) {
          return false;
        }
        break;
      case Collection.RequestPricing:
        if (!(hasPricing && collectPriceRow(row.payload, requests, pricing))) {
          return false;
        }
        break;
      default:
        break;
    }
  }
  return (
    daily.balanced() &&
    (!hasPricing ||
      conservesPricing(pricing, requests, requestClasses, requestRecipients))
  );
}

function conservesPricing(
  pricing: readonly RequestRow[],
  requests: Map<string, Request>,
  requestClasses: Balances,
  requestRecipients: Balances
): boolean {
  const classKeys = new Set<string>();
  for (const row of pricing) {
    if (row.kind === RequestRowKind.Class) {
      classKeys.add(JSON.stringify([row.requestRef, row.priceKey.unitKind]));
    }
  }
  return (
    pricing.every((row) =>
      sumPriceRow(row, requests, requestClasses, requestRecipients, classKeys)
    ) &&
    requestClasses.balanced() &&
    requestRecipients.balanced()
  );
}

function collectPriceRow(
  row: RequestRow,
  requests: Map<string, Request>,
  pricing: RequestRow[]
): boolean {
  if (row.kind !== RequestRowKind.Request) {
    pricing.push(row);
    return true;
  }
  if (requests.has(row.requestRef)) {
    return false;
  }
  requests.set(row.requestRef, row);
  return true;
}

function sumPriceRow(
  row: RequestRow,
  requests: Map<string, Request>,
  classes: Balances,
  recipients: Balances,
  classKeys: ReadonlySet<string>
): boolean {
  if (row.kind === RequestRowKind.Request) {
    return true;
  }
  const requestPricingFacts = requests.get(row.requestRef);
  const pricingClass =
    row.kind === RequestRowKind.Class ? row.priceKey : row.allocation.priceKey;
  if (
    !requestPricingFacts ||
    requestPricingFacts.priceKey.model !== pricingClass.model ||
    requestPricingFacts.priceKey.pricingTier !== pricingClass.pricingTier ||
    requestPricingFacts.priceKey.serviceTier !== pricingClass.serviceTier
  ) {
    return false;
  }
  const classKey = JSON.stringify([row.requestRef, pricingClass.unitKind]);
  if (row.kind === RequestRowKind.Class) {
    return classes.declare(classKey, row.units);
  }
  const { allocation } = row;
  if (
    !classKeys.has(classKey) ||
    allocation.date.day !==
      (requestPricingFacts.time.effectiveAt?.slice(0, 10) ?? null) ||
    !conservesAllocation(allocation)
  ) {
    return false;
  }
  classes.add(classKey, allocation.units, -1n);
  recipients.add(allocationKey(allocation), allocation.units, -1n);
  return true;
}

function measuredKey({ date, priceKey }: Measured): string {
  return JSON.stringify([
    date.day,
    priceKey.model,
    priceKey.pricingTier,
    priceKey.serviceTier ?? null,
    priceKey.unitKind,
  ]);
}

function allocationKey(row: Allocation): string {
  return JSON.stringify([measuredKey(row), recipientKey(row.recipient)]);
}

function conservesAllocation(row: Allocation): boolean {
  return (
    row.usageBreakdown === undefined ||
    row.usageBreakdown.reduce((sum, cell) => sum + BigInt(cell.units), 0n) ===
      BigInt(row.units)
  );
}

function reconciles(
  row: Extract<
    AttributionRowV1,
    { collection: typeof Collection.Reconciliation }
  >["payload"]
): boolean {
  const added = row.engineOnly.reduce(
    (sum, item) => sum + BigInt(item.units),
    0n
  );
  const removed = row.legacyOnly.reduce(
    (sum, item) => sum + BigInt(item.units),
    0n
  );
  const correction = row.matchedChanges.reduce(
    (sum, item) => sum + BigInt(item.engineUnits) - BigInt(item.legacyUnits),
    0n
  );
  return (
    BigInt(row.legacyTotal) + added - removed + correction ===
    BigInt(row.engineTotal)
  );
}

class Balances {
  private readonly balances = new Map<string, bigint>();
  private readonly declared = new Set<string>();

  add(key: string, units: number, direction: bigint): void {
    this.balances.set(
      key,
      (this.balances.get(key) ?? 0n) + BigInt(units) * direction
    );
  }

  declare(key: string, units: number): boolean {
    if (this.declared.has(key)) {
      return false;
    }
    this.declared.add(key);
    this.add(key, units, 1n);
    return true;
  }

  balanced(): boolean {
    return [...this.balances.values()].every((balance) => balance === 0n);
  }
}
