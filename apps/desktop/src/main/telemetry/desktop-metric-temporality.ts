import {
  AggregationTemporality,
  InstrumentType,
} from "@opentelemetry/sdk-metrics";

export function selectDesktopMetricTemporality(
  instrumentType: InstrumentType
): AggregationTemporality {
  if (
    instrumentType === InstrumentType.GAUGE ||
    instrumentType === InstrumentType.OBSERVABLE_GAUGE
  ) {
    return AggregationTemporality.DELTA;
  }
  return AggregationTemporality.CUMULATIVE;
}
