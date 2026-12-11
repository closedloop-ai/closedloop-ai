const REMAINDER_EPSILON = 1e-9;

export function largestRemainderAllocate(
  rawUnits: readonly number[],
  targetUnits: number
): number[] {
  const safeUnits = rawUnits.map((value) =>
    Number.isFinite(value) && value > 0 ? value : 0
  );
  const result = safeUnits.map((value) => Math.floor(value));
  if (result.length === 0) {
    return result;
  }
  const floorSum = result.reduce((sum, units) => sum + units, 0);
  const leftover = Math.round(targetUnits) - floorSum;
  const largestRemainderFirst = safeUnits
    .map((value, index) => ({
      index,
      frac: value - Math.floor(value),
      value,
    }))
    .sort((a, b) => {
      const fracDelta = b.frac - a.frac;
      return Math.abs(fracDelta) > REMAINDER_EPSILON
        ? fracDelta
        : b.value - a.value;
    })
    .map((entry) => entry.index);

  if (leftover > 0) {
    distributeSurplus(result, largestRemainderFirst, leftover);
  } else if (leftover < 0) {
    reclaimDeficit(result, largestRemainderFirst, -leftover);
  }
  return result;
}

function distributeSurplus(
  units: number[],
  orderByRemainderDesc: readonly number[],
  count: number
): void {
  const rows = orderByRemainderDesc.length;
  for (let given = 0; given < count; given += 1) {
    units[orderByRemainderDesc[given % rows]] += 1;
  }
}

/**
 * Take `count` units back, smallest fractional remainder first and never below
 * zero.
 *
 * Capping the demand at the rows' total capacity up front is what makes this
 * terminate: an impossible deficit is clamped instead of sweeping forever. Each
 * row gives up as much as it can in one go, so the whole reclaim costs at most
 * two passes over the rows regardless of how large the deficit is — the loop is
 * bounded by the ROW COUNT, not by the magnitude.
 *
 * Not dead code: the contract above lets `targetUnits` differ from the sum of
 * the parts. `largestRemainderPercents` arrives here on a negative value, where
 * the clamp above zeroes that part while its target is still summed from the
 * UNCLAMPED shares — pinned by `percent-shares.test.ts`.
 *
 * Nor is the live caller set a licence to delete it: `branch-cost-to-merge.tsx`
 * pairs its rows (`canonicalMetrics.phaseCostUsd`) with a separately-rolled-up
 * total (`canonicalMetrics.totalCostUsd`), so a target that is not the sum of
 * the parts is already what a shipped caller hands over.
 *
 * The trade-off of taking a whole row at once is that it empties the
 * smallest-remainder rows rather than shaving every row evenly. That is accepted
 * because a bounded, provably-terminating reclaim is worth more here than a
 * fairer split of a discrepancy the caller is already rendering.
 */
function reclaimDeficit(
  units: number[],
  orderByRemainderDesc: readonly number[],
  count: number
): void {
  const smallestRemainderFirst = [...orderByRemainderDesc].reverse();
  const capacity = units.reduce((sum, value) => sum + value, 0);
  let remaining = Math.min(count, capacity);
  while (remaining > 0) {
    for (const index of smallestRemainderFirst) {
      if (remaining <= 0) {
        break;
      }
      const taken = Math.min(units[index], remaining);
      units[index] -= taken;
      remaining -= taken;
    }
  }
}
