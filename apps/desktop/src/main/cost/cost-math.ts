export const MICRO_CENTS_PER_CENT = 10_000;

export const MICRO_CENTS_PER_USD = 1_000_000;

function assertSafeInteger(value: number, where: string): void {
  if (!Number.isSafeInteger(value)) {
    throw new Error(
      `cost-math: ${where} produced a non-safe-integer micro-cents value: ${value}`
    );
  }
}

export function usdToMicroCents(usd: number): number {
  if (!Number.isFinite(usd)) {
    throw new Error(
      `cost-math: usdToMicroCents got a non-finite value: ${usd}`
    );
  }
  const micro = Math.round(usd * MICRO_CENTS_PER_USD);
  assertSafeInteger(micro, "usdToMicroCents");
  return micro;
}

export function centsToMicroCents(cents: number): number {
  if (!Number.isFinite(cents)) {
    throw new Error(
      `cost-math: centsToMicroCents got a non-finite value: ${cents}`
    );
  }
  const micro = Math.round(cents * MICRO_CENTS_PER_CENT);
  assertSafeInteger(micro, "centsToMicroCents");
  return micro;
}

export function parseDecimalCentsToMicroCents(raw: string): number {
  const s = raw.trim();
  const m = /^([+-]?)(\d+)(?:\.(\d+))?$/.exec(s);
  if (!m) {
    throw new Error(
      `cost-math: not a decimal cents string: ${JSON.stringify(raw)}`
    );
  }
  const sign = m[1] === "-" ? -1 : 1;
  const intPart = m[2];
  const fracPart = m[3] ?? "";

  const intMicro = Number(intPart) * MICRO_CENTS_PER_CENT;
  const scaled = fracPart.slice(0, 4).padEnd(4, "0");
  let fracMicro = Number(scaled);
  const roundingDigit = fracPart.charAt(4);
  if (roundingDigit !== "" && Number(roundingDigit) >= 5) {
    fracMicro += 1;
  }

  const micro = sign * (intMicro + fracMicro);
  assertSafeInteger(micro, "parseDecimalCentsToMicroCents");
  return micro;
}

export function microCentsToUsd(microCents: number): number {
  assertSafeInteger(microCents, "microCentsToUsd input");
  return microCents / MICRO_CENTS_PER_USD;
}

export function sumMicroCents(values: readonly number[]): number {
  let total = 0;
  for (const value of values) {
    assertSafeInteger(value, "sumMicroCents element");
    total += value;
    assertSafeInteger(total, "sumMicroCents running total");
  }
  return total;
}

export type DriftResult = {
  driftMicroCents: number;
  driftPct: number | null;
};

export function computeDrift(
  localMicroCents: number,
  vendorMicroCents: number
): DriftResult {
  assertSafeInteger(localMicroCents, "computeDrift local");
  assertSafeInteger(vendorMicroCents, "computeDrift vendor");
  const driftMicroCents = localMicroCents - vendorMicroCents;
  assertSafeInteger(driftMicroCents, "computeDrift difference");
  const driftPct =
    vendorMicroCents === 0 ? null : (driftMicroCents / vendorMicroCents) * 100;
  return { driftMicroCents, driftPct };
}
