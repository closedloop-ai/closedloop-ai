export type AllocationDayShare = {
  recipientKey: string;
  bucketStart: Date;
  provenTokens: number;
  estimatedTokens: number;
  provenCostMicros: number | null;
  estimatedCostMicros: number | null;
};

export function dayShareOf(row: {
  recipientKey: string;
  day: string;
  provenTokens: string;
  estimatedTokens: string;
  provenMicros: string | null;
  estimatedMicros: string | null;
}): AllocationDayShare {
  return {
    recipientKey: row.recipientKey,
    bucketStart: new Date(`${row.day}T00:00:00.000Z`),
    provenTokens: Number(row.provenTokens),
    estimatedTokens: Number(row.estimatedTokens),
    provenCostMicros:
      row.provenMicros === null ? null : Number(row.provenMicros),
    estimatedCostMicros:
      row.estimatedMicros === null ? null : Number(row.estimatedMicros),
  };
}
