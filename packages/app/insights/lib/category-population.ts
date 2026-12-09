import type {
  CategoryBucket,
  CategoryPopulation,
} from "@closedloop-ai/loops-api/insights";

export function categoryPopulation(
  buckets: readonly CategoryBucket[]
): CategoryPopulation | undefined {
  const first = buckets[0]?.population;
  if (first === undefined) {
    return undefined;
  }
  if (!(isCount(first.total) && isCount(first.categories))) {
    return undefined;
  }
  let sliceSum = 0;
  for (const bucket of buckets) {
    const population = bucket.population;
    if (
      population === undefined ||
      population.total !== first.total ||
      population.categories !== first.categories ||
      !isCount(bucket.value)
    ) {
      return undefined;
    }
    sliceSum += bucket.value;
  }
  const omitted = first.categories - buckets.length;
  if (omitted < 0) {
    return undefined;
  }
  const consistent =
    omitted === 0
      ? first.total === sliceSum
      : first.total >= sliceSum + omitted;
  if (!consistent) {
    return undefined;
  }
  return { total: first.total, categories: first.categories };
}

function isCount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}
