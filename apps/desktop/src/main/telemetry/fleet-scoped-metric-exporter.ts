import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import type { Attributes } from "@opentelemetry/api";
import { resourceFromAttributes } from "@opentelemetry/resources";
import type {
  PushMetricExporter,
  ResourceMetrics,
} from "@opentelemetry/sdk-metrics";

export const FleetMetricResourceAttributeKeys = [
  TelemetryAttribute.ServiceName,
  TelemetryAttribute.ServiceVersion,
  TelemetryAttribute.DeploymentEnvironmentName,
] as const;

export function withFleetScopedResource(
  exporter: PushMetricExporter
): PushMetricExporter {
  const wrapped: PushMetricExporter = {
    export(
      metrics: ResourceMetrics,
      resultCallback: Parameters<PushMetricExporter["export"]>[1]
    ): void {
      exporter.export(
        {
          ...metrics,
          resource: fleetScopedResource(metrics.resource.attributes),
        },
        resultCallback
      );
    },
    forceFlush: () => exporter.forceFlush(),
    shutdown: () => exporter.shutdown(),
  };
  const selectAggregation = exporter.selectAggregation?.bind(exporter);
  if (selectAggregation) {
    wrapped.selectAggregation = selectAggregation;
  }
  const selectAggregationTemporality =
    exporter.selectAggregationTemporality?.bind(exporter);
  if (selectAggregationTemporality) {
    wrapped.selectAggregationTemporality = selectAggregationTemporality;
  }
  return wrapped;
}

function fleetScopedResource(attributes: Attributes) {
  const fleetAttributes: Attributes = {};
  for (const key of FleetMetricResourceAttributeKeys) {
    const value = attributes[key];
    if (value !== undefined) {
      fleetAttributes[key] = value;
    }
  }
  return resourceFromAttributes(fleetAttributes);
}
