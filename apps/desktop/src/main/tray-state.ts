import type { CloudSocketStatus } from "./cloud/cloud-protocol.js";
import type { DesktopTray } from "./tray.js";

export type TrayStateInputs = {
  tray: DesktopTray;
  gatewayHealthy: boolean;
  getActivePort: () => number;
  agentMonitorFailed: boolean;
  agentMonitorFailureReason: string | null;
  cloudStatus: CloudSocketStatus;
};

export function refreshDesktopTrayState(
  inputs: TrayStateInputs,
  explicitDetails?: string
): void {
  const port = inputs.getActivePort();
  if (!inputs.gatewayHealthy) {
    inputs.tray.setState(
      "error",
      explicitDetails ?? `Gateway down on port ${port}`
    );
    return;
  }

  if (inputs.agentMonitorFailed) {
    inputs.tray.setState(
      "degraded",
      explicitDetails ??
        inputs.agentMonitorFailureReason ??
        `Serving on localhost:${port} | agent monitor unavailable`
    );
    return;
  }

  if (inputs.cloudStatus.state === "online") {
    inputs.tray.setState(
      "ready",
      explicitDetails ??
        `Serving on localhost:${port} | cloud: online (${inputs.cloudStatus.targetId})`
    );
    return;
  }

  if (inputs.cloudStatus.state === "degraded") {
    inputs.tray.setState(
      "degraded",
      explicitDetails ??
        `Serving on localhost:${port} | cloud degraded: ${inputs.cloudStatus.error}`
    );
    return;
  }

  if (inputs.cloudStatus.state === "disabled") {
    inputs.tray.setState(
      "ready",
      explicitDetails ?? `Serving on localhost:${port} | cloud: off`
    );
    return;
  }

  inputs.tray.setState(
    "ready",
    explicitDetails ?? `Serving on localhost:${port} | cloud: connecting`
  );
}
