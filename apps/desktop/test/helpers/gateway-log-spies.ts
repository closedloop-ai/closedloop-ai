import { vi } from "vitest";
import { gatewayLog } from "../../src/main/logging/gateway-logger.js";

export function silenceWarnings() {
  return vi.spyOn(gatewayLog, "warn").mockImplementation(() => undefined);
}
