import { vi } from "vitest";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import { Observability } from "../src/main/telemetry/observability.js";
import { setTelemetryDeliverable } from "../src/main/telemetry/telemetry-delivery-readiness.js";
import type { EnrichedTelemetryEvent } from "../src/main/telemetry/telemetry-service.js";

export type GiveUpTelemetryCapture = {
  events: EnrichedTelemetryEvent[];
  categoriesOf: (category: string) => EnrichedTelemetryEvent[];
  setDeliverable: (deliverable: boolean) => void;
};

export function installGiveUpTelemetryCapture(): GiveUpTelemetryCapture {
  const events: EnrichedTelemetryEvent[] = [];
  let deliverable = true;
  setTelemetryDeliverable(() => deliverable);
  vi.spyOn(gatewayLog, "warn").mockImplementation(() => undefined);
  vi.spyOn(gatewayLog, "info").mockImplementation(() => undefined);
  Observability.init({
    telemetrySend: (event) => {
      if (deliverable) {
        events.push(event);
      }
    },
  });
  return {
    events,
    categoriesOf: (category) =>
      events.filter((event) => event.category === category),
    setDeliverable: (next) => {
      deliverable = next;
    },
  };
}

export function resetGiveUpTelemetryCapture(): void {
  setTelemetryDeliverable(null);
  Observability.reset();
}
