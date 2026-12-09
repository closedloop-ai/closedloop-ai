export const COMPLETENESS_GATE_MARKER =
  "materialized_watermark.source_max_event_created_at";

export const SOURCE_WATERMARK_MARKER = 'AS "malformedSessionCount"';

export const REFRESH_QUEUE_MARKER = 'AS "needsBackfill"';

export const ROLLUP_STATE_READ_MARKER =
  'backfill_completed_at AS "backfillCompletedAt"';
