import { z } from "zod";

export type OutboxClearResult = {
  deletedRowCount: number;
};

export type OutboxClearVerdict = {
  cleared: boolean;
  deletedRowCount?: number;
};

export const OUTBOX_CLEAR_RESULT_SHAPE = {
  deletedRowCount: z.number().int().nonnegative(),
} satisfies Record<keyof OutboxClearResult, z.ZodTypeAny>;

const outboxClearResultBoundarySchema = z.looseObject(
  OUTBOX_CLEAR_RESULT_SHAPE
);

const outboxClearCountProbeSchema = z.looseObject({
  deletedRowCount: z.unknown().optional(),
});

export const OutboxClearCountKind = {
  Measured: "measured",
  Absent: "absent",
  Malformed: "malformed",
} as const;

export type OutboxClearCountKind =
  (typeof OutboxClearCountKind)[keyof typeof OutboxClearCountKind];

export type OutboxClearCountReading =
  | { kind: typeof OutboxClearCountKind.Measured; deletedRowCount: number }
  | { kind: typeof OutboxClearCountKind.Absent }
  | { kind: typeof OutboxClearCountKind.Malformed };

export function readClearedRowCount(value: unknown): OutboxClearCountReading {
  const parsed = outboxClearResultBoundarySchema.safeParse(value);
  if (parsed.success) {
    return {
      kind: OutboxClearCountKind.Measured,
      deletedRowCount: parsed.data.deletedRowCount,
    };
  }
  const probed = outboxClearCountProbeSchema.safeParse(value);
  if (!(probed.success && carriesOwnDeletedRowCount(value))) {
    return { kind: OutboxClearCountKind.Absent };
  }
  return { kind: OutboxClearCountKind.Malformed };
}

function carriesOwnDeletedRowCount(value: unknown): boolean {
  return (
    typeof value === "object" &&
    value !== null &&
    Object.hasOwn(value, "deletedRowCount")
  );
}
