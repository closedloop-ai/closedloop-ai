import { type ElectronApplication, expect } from "@playwright/test";
import type { E2eCloudSyncProgress } from "./cloud-sync-progress-fixture";

const CONTROL_KEY = "__clE2eCloudSyncProgress";

type CloudSyncProgressControl = {
  current: E2eCloudSyncProgress | null;
  served: number;
  push: (sample: E2eCloudSyncProgress) => void;
};

const SAMPLE_SERVED_TIMEOUT_MS = 20_000;

type CloudSyncControlRequest =
  | { key: string; operation: "push"; progress: E2eCloudSyncProgress }
  | { key: string; operation: "served" };

function callCloudSyncControl(
  app: ElectronApplication,
  request: CloudSyncControlRequest
): Promise<number> {
  return app.evaluate((_electron, input) => {
    const control: CloudSyncProgressControl | undefined = Reflect.get(
      globalThis,
      input.key
    );
    if (!control) {
      throw new Error(
        "the cloud-sync progress preload was never installed — the launch must pass `cloudReadReadiness`"
      );
    }
    if (input.operation === "push") {
      control.push(input.progress);
    }
    return control.served;
  }, request);
}

export async function pushCloudSyncProgress(
  app: ElectronApplication,
  progress: E2eCloudSyncProgress
): Promise<void> {
  await callCloudSyncControl(app, {
    key: CONTROL_KEY,
    operation: "push",
    progress,
  });
  await expect
    .poll(
      () =>
        callCloudSyncControl(app, { key: CONTROL_KEY, operation: "served" }),
      { timeout: SAMPLE_SERVED_TIMEOUT_MS }
    )
    .toBeGreaterThan(0);
}
