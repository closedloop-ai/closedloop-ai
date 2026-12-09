import { Prisma } from "@repo/database";
import { log } from "@repo/observability/log";

export type DeliveryPointAttributionRow = {
  readonly id: string;
  readonly points: Prisma.Decimal;
  readonly branchArtifactId: string | null;
  readonly providerInteractionId: string | null;
  readonly deliveredOn: Date;
};

export type DeliveryPointWindow = {
  readonly start?: Date;
  readonly end?: Date;
};

export type BranchDeliveryPointsTotal = {
  readonly branchArtifactId: string;
  readonly points: Prisma.Decimal;
  readonly interactionCount: number;
  readonly rowCount: number;
};

export type UnattributedDeliveryPoints = {
  readonly rowCount: number;
  readonly unresolvedBranchRowCount: number;
  readonly unresolvedBranchRowCountByBranchArtifactId: ReadonlyMap<
    string,
    number
  >;
  readonly corruptStoredShareRowCountByBranchArtifactId: ReadonlyMap<
    string,
    number
  >;
  readonly cohortUnresolvedRowCount: number;
  readonly cohortCorruptStoredShareRowCount: number;
  readonly interactionIds: readonly string[];
};

export type DeliveryPointAttribution = {
  readonly byBranchArtifactId: ReadonlyMap<string, BranchDeliveryPointsTotal>;
  readonly attributedPoints: Prisma.Decimal | null;
  readonly cohortPoints: Prisma.Decimal | null;
  readonly unattributed: UnattributedDeliveryPoints;
};

export function attributeDeliveryPoints(
  rows: readonly DeliveryPointAttributionRow[],
  requestedBranchArtifactIds: readonly string[],
  window?: DeliveryPointWindow
): DeliveryPointAttribution {
  const requested = new Set(requestedBranchArtifactIds);
  const totals = new Map<string, MutableBranchTotal>();
  const cohort: MutableCohortRecovery = {
    points: null,
    unresolvedRowCount: 0,
    corruptStoredShareRowCount: 0,
  };
  const unattributed: MutableUnattributed = {
    rowCount: 0,
    unresolvedBranchRowCount: 0,
    unresolvedByBranchArtifactId: new Map<string, number>(),
    corruptStoredShareByBranchArtifactId: new Map<string, number>(),
    interactionIds: new Set<string>(),
  };

  for (const group of groupByInteraction(rows, window)) {
    const branchArtifactId = soleResolvedBranch(group.rows);
    if (branchArtifactId === null) {
      refuse(
        unattributed,
        group,
        DeliveryPointRefusal.NoSoleBranch,
        requestedBranchesNamedBy(group.rows, requested)
      );
      recoverForCohort(cohort, group, requested);
      continue;
    }
    if (!requested.has(branchArtifactId)) {
      continue;
    }
    const corrupt = illegalStoredPointsRows(group.counted);
    if (corrupt.length > 0) {
      reportCorruptStoredPoints([branchArtifactId], group, corrupt);
      refuse(unattributed, group, DeliveryPointRefusal.CorruptStoredShare, [
        branchArtifactId,
      ]);
      cohort.corruptStoredShareRowCount += group.counted.length;
      continue;
    }
    accumulate(totals, branchArtifactId, group);
  }

  const attributedPoints = sumAttributed(totals);
  return {
    byBranchArtifactId: freezeTotals(totals),
    attributedPoints,
    cohortPoints: sumCohortPoints(attributedPoints, cohort.points),
    unattributed: {
      rowCount: unattributed.rowCount,
      unresolvedBranchRowCount: unattributed.unresolvedBranchRowCount,
      cohortUnresolvedRowCount: cohort.unresolvedRowCount,
      cohortCorruptStoredShareRowCount: cohort.corruptStoredShareRowCount,
      unresolvedBranchRowCountByBranchArtifactId: new Map(
        unattributed.unresolvedByBranchArtifactId
      ),
      corruptStoredShareRowCountByBranchArtifactId: new Map(
        unattributed.corruptStoredShareByBranchArtifactId
      ),
      interactionIds: [...unattributed.interactionIds].sort(),
    },
  };
}

export function branchDeliveryPoints(
  attribution: DeliveryPointAttribution,
  branchArtifactId: string
): Prisma.Decimal | null {
  return attribution.byBranchArtifactId.get(branchArtifactId)?.points ?? null;
}

export function branchUnresolvedRowCount(
  attribution: DeliveryPointAttribution,
  branchArtifactId: string
): number {
  return (
    attribution.unattributed.unresolvedBranchRowCountByBranchArtifactId.get(
      branchArtifactId
    ) ?? 0
  );
}

export function branchCorruptStoredShareRowCount(
  attribution: DeliveryPointAttribution,
  branchArtifactId: string
): number {
  return (
    attribution.unattributed.corruptStoredShareRowCountByBranchArtifactId.get(
      branchArtifactId
    ) ?? 0
  );
}

type InteractionGroup = {
  readonly interactionId: string | null;
  readonly rows: DeliveryPointAttributionRow[];
  readonly counted: DeliveryPointAttributionRow[];
};

type MutableBranchTotal = {
  points: Prisma.Decimal;
  readonly interactionKeys: Set<string>;
  rowCount: number;
};

function groupByInteraction(
  rows: readonly DeliveryPointAttributionRow[],
  window: DeliveryPointWindow | undefined
): InteractionGroup[] {
  const groups = new Map<string, InteractionGroup>();
  for (const row of rows) {
    const key = row.providerInteractionId ?? `row:${row.id}`;
    const existing = groups.get(key);
    const counted = isWithinDeliveryWindow(row, window);
    if (existing) {
      existing.rows.push(row);
      if (counted) {
        existing.counted.push(row);
      }
      continue;
    }
    groups.set(key, {
      interactionId: row.providerInteractionId,
      rows: [row],
      counted: counted ? [row] : [],
    });
  }
  return [...groups.values()];
}

function isWithinDeliveryWindow(
  row: DeliveryPointAttributionRow,
  window: DeliveryPointWindow | undefined
): boolean {
  if (window === undefined) {
    return true;
  }
  const delivered = row.deliveredOn.getTime();
  if (window.start !== undefined && delivered < window.start.getTime()) {
    return false;
  }
  return !(window.end !== undefined && delivered > window.end.getTime());
}

function soleResolvedBranch(
  rows: readonly DeliveryPointAttributionRow[]
): string | null {
  let sole: string | null = null;
  for (const row of rows) {
    if (row.branchArtifactId === null) {
      continue;
    }
    if (sole !== null && sole !== row.branchArtifactId) {
      return null;
    }
    sole = row.branchArtifactId;
  }
  return sole;
}

function accumulate(
  totals: Map<string, MutableBranchTotal>,
  branchArtifactId: string,
  group: InteractionGroup
): void {
  const total = totals.get(branchArtifactId) ?? {
    points: new Prisma.Decimal(0),
    interactionKeys: new Set<string>(),
    rowCount: 0,
  };
  for (const row of group.counted) {
    total.points = total.points.plus(row.points);
    total.rowCount += 1;
  }
  total.interactionKeys.add(group.interactionId ?? `row:${group.rows[0].id}`);
  totals.set(branchArtifactId, total);
}

function freezeTotals(
  totals: ReadonlyMap<string, MutableBranchTotal>
): ReadonlyMap<string, BranchDeliveryPointsTotal> {
  const frozen = new Map<string, BranchDeliveryPointsTotal>();
  for (const [branchArtifactId, total] of totals) {
    frozen.set(branchArtifactId, {
      branchArtifactId,
      points: total.points,
      interactionCount: total.interactionKeys.size,
      rowCount: total.rowCount,
    });
  }
  return frozen;
}

function sumAttributed(
  totals: ReadonlyMap<string, MutableBranchTotal>
): Prisma.Decimal | null {
  if (totals.size === 0) {
    return null;
  }
  let sum = new Prisma.Decimal(0);
  for (const total of totals.values()) {
    sum = sum.plus(total.points);
  }
  return sum;
}

type MutableUnattributed = {
  rowCount: number;
  unresolvedBranchRowCount: number;
  readonly unresolvedByBranchArtifactId: Map<string, number>;
  readonly corruptStoredShareByBranchArtifactId: Map<string, number>;
  readonly interactionIds: Set<string>;
};

const DeliveryPointRefusal = {
  CorruptStoredShare: "corruptStoredShare",
  NoSoleBranch: "noSoleBranch",
} as const;
type DeliveryPointRefusal =
  (typeof DeliveryPointRefusal)[keyof typeof DeliveryPointRefusal];

function refuse(
  unattributed: MutableUnattributed,
  group: InteractionGroup,
  cause: DeliveryPointRefusal,
  shortForBranchArtifactIds: readonly string[]
): void {
  if (group.counted.length === 0) {
    return;
  }
  unattributed.rowCount += group.counted.length;
  if (cause === DeliveryPointRefusal.NoSoleBranch) {
    unattributed.unresolvedBranchRowCount += group.counted.length;
  }
  const byBranch =
    cause === DeliveryPointRefusal.NoSoleBranch
      ? unattributed.unresolvedByBranchArtifactId
      : unattributed.corruptStoredShareByBranchArtifactId;
  for (const branchArtifactId of shortForBranchArtifactIds) {
    byBranch.set(
      branchArtifactId,
      (byBranch.get(branchArtifactId) ?? 0) + group.counted.length
    );
  }
  if (group.interactionId !== null) {
    unattributed.interactionIds.add(group.interactionId);
  }
}

function requestedBranchesNamedBy(
  rows: readonly DeliveryPointAttributionRow[],
  requested: ReadonlySet<string>
): string[] {
  const named = new Set<string>();
  for (const row of rows) {
    if (row.branchArtifactId !== null && requested.has(row.branchArtifactId)) {
      named.add(row.branchArtifactId);
    }
  }
  return [...named];
}

type MutableCohortRecovery = {
  points: Prisma.Decimal | null;
  unresolvedRowCount: number;
  corruptStoredShareRowCount: number;
};

function refusalIsWhollyInsideCohort(
  rows: readonly DeliveryPointAttributionRow[],
  requested: ReadonlySet<string>
): boolean {
  let sawResolved = false;
  for (const row of rows) {
    if (row.branchArtifactId === null) {
      continue;
    }
    if (!requested.has(row.branchArtifactId)) {
      return false;
    }
    sawResolved = true;
  }
  return sawResolved;
}

function recoverForCohort(
  cohort: MutableCohortRecovery,
  group: InteractionGroup,
  requested: ReadonlySet<string>
): void {
  if (!refusalIsWhollyInsideCohort(group.rows, requested)) {
    cohort.unresolvedRowCount += group.counted.length;
    return;
  }
  const corrupt = illegalStoredPointsRows(group.counted);
  if (corrupt.length > 0) {
    reportCorruptStoredPoints(
      requestedBranchesNamedBy(group.rows, requested),
      group,
      corrupt
    );
    cohort.corruptStoredShareRowCount += group.counted.length;
    return;
  }
  let points = cohort.points ?? new Prisma.Decimal(0);
  for (const row of group.counted) {
    points = points.plus(row.points);
  }
  cohort.points = points;
}

function sumCohortPoints(
  attributed: Prisma.Decimal | null,
  recovered: Prisma.Decimal | null
): Prisma.Decimal | null {
  if (attributed === null && recovered === null) {
    return null;
  }
  return (attributed ?? new Prisma.Decimal(0)).plus(
    recovered ?? new Prisma.Decimal(0)
  );
}

function isLegalStoredPoints(points: Prisma.Decimal): boolean {
  return points.isFinite() && points.greaterThanOrEqualTo(0);
}

function illegalStoredPointsRows(
  rows: readonly DeliveryPointAttributionRow[]
): DeliveryPointAttributionRow[] {
  return rows.filter((row) => !isLegalStoredPoints(row.points));
}

function reportCorruptStoredPoints(
  branchArtifactIds: readonly string[],
  group: InteractionGroup,
  corrupt: readonly DeliveryPointAttributionRow[]
): void {
  log.error("[pensero/attribution] Corrupt stored delivery points", {
    branchArtifactIds,
    providerInteractionId: group.interactionId,
    rejectedRowCount: group.counted.length,
    corruptRows: corrupt.map((row) => ({
      id: row.id,
      points: row.points.toString(),
    })),
  });
}
