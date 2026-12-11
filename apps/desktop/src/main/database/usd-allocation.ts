import { nullableNumber, numberOrZero } from "./db-helpers.js";

export function allocateRoundedUsdValues(
  values: Readonly<Record<string, number>>,
  targetTotal?: number
): Record<string, number> {
  const entries = Object.entries(values).map(([key, value]) => {
    const exactCents = value * 100;
    const allocatedCents = Math.trunc(exactCents);
    return {
      allocatedCents,
      key,
      remainder: exactCents - allocatedCents,
      value,
    };
  });
  if (entries.length === 0) {
    return {};
  }

  const targetCents = Math.round((targetTotal ?? stableUsdSum(entries)) * 100);
  let remainingCents =
    targetCents - entries.reduce((sum, entry) => sum + entry.allocatedCents, 0);
  const direction = Math.sign(remainingCents);

  if (direction !== 0) {
    const candidates = entries
      .filter((entry) =>
        direction > 0 ? entry.remainder > 0 : entry.remainder < 0
      )
      .sort((a, b) => compareUsdRemainders(a, b, direction));
    const apportioned = Math.min(Math.abs(remainingCents), candidates.length);
    for (let index = 0; index < apportioned; index += 1) {
      candidates[index].allocatedCents += direction;
    }
    remainingCents -= direction * apportioned;
  }

  if (remainingCents !== 0) {
    const recipient = entries.reduce((largest, entry) =>
      compareUsdMagnitude(entry, largest) < 0 ? entry : largest
    );
    recipient.allocatedCents += remainingCents;
  }

  return Object.fromEntries(
    entries.map((entry) => [
      entry.key,
      normalizeUsdZero(entry.allocatedCents / 100),
    ])
  );
}

type UsdAllocationEntry = {
  allocatedCents: number;
  key: string;
  remainder: number;
  value: number;
};

function stableUsdSum(entries: readonly UsdAllocationEntry[]): number {
  return [...entries]
    .sort((a, b) => compareUsdKeys(a.key, b.key))
    .reduce((sum, entry) => sum + entry.value, 0);
}

function compareUsdRemainders(
  a: UsdAllocationEntry,
  b: UsdAllocationEntry,
  direction: number
): number {
  const difference =
    direction > 0 ? b.remainder - a.remainder : a.remainder - b.remainder;
  return difference || compareUsdKeys(a.key, b.key);
}

function compareUsdMagnitude(
  a: UsdAllocationEntry,
  b: UsdAllocationEntry
): number {
  return Math.abs(b.value) - Math.abs(a.value) || compareUsdKeys(a.key, b.key);
}

function compareUsdKeys(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

function normalizeUsdZero(value: number): number {
  return value === 0 ? 0 : value;
}

export type ModelSpendRow = {
  model: string;
  value: number | bigint | string | null | undefined;
  total: number | bigint | string | null | undefined;
};

export function allocateModelSpendBuckets(
  rows: readonly ModelSpendRow[]
): Record<string, number> {
  return allocateRoundedUsdValues(
    Object.fromEntries(rows.map((row) => [row.model, numberOrZero(row.value)])),
    nullableNumber(rows[0]?.total) ?? undefined
  );
}
