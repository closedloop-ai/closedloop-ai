import { DocSyncRequestKind, withDb } from "@repo/database";
import { emitTelemetryMetric } from "@repo/observability/telemetry/metrics";
import { Origin } from "@repo/observability/telemetry/origin";

export const DocSyncRequestGauge = {
  Pending: "doc_sync_pending_requests",
  OldestAgeMs: "doc_sync_oldest_request_age_ms",
} as const;
export type DocSyncRequestGauge =
  (typeof DocSyncRequestGauge)[keyof typeof DocSyncRequestGauge];

type DocSyncRequestGaugeSample = {
  metric: DocSyncRequestGauge;
  value: number;
  kind: DocSyncRequestKind;
  origin: typeof Origin.Api;
};

export async function emitDocSyncRequestGauges(
  now = new Date()
): Promise<void> {
  const rows = await withDb((db) =>
    db.docSyncRequest.groupBy({
      by: ["kind"],
      _count: { _all: true },
      _min: { createdAt: true },
    })
  );
  const byKind = new Map(rows.map((row) => [row.kind, row]));
  for (const kind of Object.values(DocSyncRequestKind)) {
    const row = byKind.get(kind);
    emitGauge(DocSyncRequestGauge.Pending, kind, row?._count._all ?? 0);
    const oldest = row?._min.createdAt;
    if (oldest) {
      emitGauge(
        DocSyncRequestGauge.OldestAgeMs,
        kind,
        now.getTime() - oldest.getTime()
      );
    }
  }
}

function emitGauge(
  metric: DocSyncRequestGauge,
  kind: DocSyncRequestKind,
  value: number
): void {
  emitTelemetryMetric<DocSyncRequestGaugeSample>({
    metric,
    value,
    kind,
    origin: Origin.Api,
  });
}
