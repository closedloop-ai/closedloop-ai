import type { SyncedAgentSession } from "@repo/api/src/types/agent-session";
import { asAutonomyBand } from "@repo/api/src/types/session-activity-metrics";
import { normalizeSessionActivityMetrics } from "@repo/api/src/types/session-activity-metrics-normalize";
import { Prisma } from "@repo/database";
import type { AgentSessionUpsertTx } from "./records";

export async function persistSessionActivityMetrics(
  tx: AgentSessionUpsertTx,
  artifactId: string,
  session: Pick<SyncedAgentSession, "activityMetrics">,
  watermarkAllowsWrite: boolean
): Promise<boolean> {
  if (!watermarkAllowsWrite) {
    return false;
  }
  const raw = session.activityMetrics;
  if (raw === undefined) {
    return false;
  }
  if (raw === null) {
    const retracted = await tx.agentSessionActivityMetrics.deleteMany({
      where: { agentSessionId: artifactId },
    });
    return retracted.count > 0;
  }
  const metrics = normalizeSessionActivityMetrics(raw);
  const carried = <K extends keyof typeof raw>(key: K) =>
    raw[key] !== undefined;
  const data: ActivityMetricsColumns = {};
  if (carried("autonomyBand")) {
    data.autonomyBand = asAutonomyBand(metrics.autonomyBand);
  }
  if (carried("coverage")) {
    data.coverage = metrics.coverage;
  }
  if (
    carried("spendLowConfUsd") &&
    carried("spendMediumConfUsd") &&
    carried("spendHighConfUsd")
  ) {
    data.spendLowConfUsd = toDecimal(metrics.spendLowConfUsd);
    data.spendMediumConfUsd = toDecimal(metrics.spendMediumConfUsd);
    data.spendHighConfUsd = toDecimal(metrics.spendHighConfUsd);
  }
  if (carried("segmentCount")) {
    data.segmentCount = metrics.segmentCount;
  }
  if (carried("coveredSegmentCount")) {
    data.coveredSegmentCount = metrics.coveredSegmentCount;
  }
  if (carried("classifierVersion")) {
    data.classifierVersion = metrics.classifierVersion;
  }
  if (carried("metricVersion")) {
    data.metricVersion = metrics.metricVersion;
  }
  if (Object.keys(data).length === 0) {
    return false;
  }
  if (Object.values(data).every((value) => value === null)) {
    const cleared = await tx.agentSessionActivityMetrics.updateMany({
      where: { agentSessionId: artifactId },
      data,
    });
    return cleared.count > 0;
  }
  await tx.agentSessionActivityMetrics.upsert({
    where: { agentSessionId: artifactId },
    create: { agentSessionId: artifactId, ...data },
    update: data,
    select: { agentSessionId: true },
  });
  return true;
}

type ActivityMetricsColumns = Partial<
  Omit<
    Prisma.AgentSessionActivityMetricsUncheckedCreateInput,
    "agentSessionId" | "createdAt" | "updatedAt"
  >
>;

function toDecimal(value: number | null): Prisma.Decimal | null {
  return value === null ? null : new Prisma.Decimal(value);
}
