export function opencodeFileCreatedAt(
  timeCreated: unknown,
  timeUpdated: unknown,
  report: (message: string) => void
): { fileCreatedAt?: number } {
  const created = usableEpochMs(timeCreated);
  if (created === undefined) {
    if (!isAbsentCell(timeCreated)) {
      report(
        `session.time_created ${String(timeCreated)} is not a usable epoch; fileCreatedAt is omitted`
      );
    }
    return {};
  }
  const updated = usableEpochMs(timeUpdated);
  if (updated !== undefined && created > updated) {
    return {};
  }
  return { fileCreatedAt: created };
}

function usableEpochMs(cell: unknown): number | undefined {
  if (
    typeof cell !== "number" &&
    typeof cell !== "bigint" &&
    typeof cell !== "string"
  ) {
    return;
  }
  const value = Number(cell);
  if (
    !Number.isFinite(value) ||
    value <= 0 ||
    Number.isNaN(new Date(value).getTime())
  ) {
    return;
  }
  return value;
}

function isAbsentCell(cell: unknown): boolean {
  return cell === null || cell === undefined || cell === 0 || cell === 0n;
}
