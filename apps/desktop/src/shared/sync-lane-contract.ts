export const OutboxStatus = {
  Pending: "pending",
  DeadLettered: "dead_lettered",
  Withheld: "withheld",
} as const;
export type OutboxStatus = (typeof OutboxStatus)[keyof typeof OutboxStatus];

export function asOutboxStatus(value: string): OutboxStatus | null {
  if (
    value === OutboxStatus.Pending ||
    value === OutboxStatus.DeadLettered ||
    value === OutboxStatus.Withheld
  ) {
    return value;
  }
  return null;
}
