export const CURRENT_DATA_REVISION_POLICY_PAIR = {
  base: 115,
  attribution: 118,
} as const;

export const DATA_REVISION_POLICY_PAIRS: readonly {
  readonly base: number;
  readonly attribution: number;
}[] = [
  { base: 112, attribution: 113 },
  { base: 112, attribution: 114 },
  { base: 115, attribution: 116 },
  { base: 115, attribution: 117 },
  CURRENT_DATA_REVISION_POLICY_PAIR,
];

export function areDataRevisionPolicyPeers(
  left: number,
  right: number
): boolean {
  return DATA_REVISION_POLICY_PAIRS.some(
    (pair) =>
      (left === pair.base && right === pair.attribution) ||
      (left === pair.attribution && right === pair.base)
  );
}
