import { type Decision, Remainder, recipientKey } from "./recipient.ts";

export type RecordedPart = { amount: number; recipient: Decision["recipient"] };

export function recordedBreakdown(
  total: number,
  parts: readonly RecordedPart[],
  unitsPerCent: number
): RecordedPart[] | undefined {
  if (
    !(parts.length && Number.isSafeInteger(total)) ||
    total < 0 ||
    !Number.isSafeInteger(unitsPerCent) ||
    unitsPerCent < 1 ||
    parts.some(({ amount }) => !Number.isSafeInteger(amount) || amount < 0)
  ) {
    return;
  }
  const used = parts.reduce((sum, { amount }) => sum + amount, 0);
  if (!Number.isSafeInteger(used) || used - total >= unitsPerCent) {
    return;
  }
  if (used >= total) {
    return [...parts];
  }
  const unknownKey = Remainder.Unknown;
  const existing = parts.findIndex(
    ({ recipient }) => recipientKey(recipient) === unknownKey
  );
  if (existing === -1) {
    return [
      ...parts,
      { amount: total - used, recipient: { kind: Remainder.Unknown } },
    ];
  }
  return parts.map((part, index) =>
    index === existing ? { ...part, amount: part.amount + total - used } : part
  );
}
