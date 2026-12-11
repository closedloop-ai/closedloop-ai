import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { KeylessTelemetrySignal } from "@repo/shared-platform/keyless-telemetry";
import {
  asOtlpRecordArray,
  decodeOtlpAttributes,
} from "@repo/shared-platform/otlp/decode-utilities";
import {
  getOtlpRequestType,
  OtlpExportKind,
} from "@repo/shared-platform/otlp/proto-descriptor";
import type {
  Harness,
  NormalizedSession,
} from "../../src/main/collectors/types.js";
import type {
  Importer,
  ImportResult,
} from "../../src/main/dashboard/agent-dashboard-db-types.js";
import type { DesktopTelemetryTransport } from "../../src/main/telemetry/api-otlp-telemetry-transport.js";
import {
  createDesktopOtelRuntime,
  type DesktopOtelRuntime,
} from "../../src/main/telemetry/app-otel-runtime.js";

export const SESSION = {
  sessionId: "session-1",
} as unknown as NormalizedSession;

export const HARNESS = "claude" as Harness;

export const NO_AUTOMATIC_TICK_MS = 600_000;

export type StubTransport = DesktopTelemetryTransport & {
  shipments: Array<{ signal: KeylessTelemetrySignal; body: Uint8Array }>;
};

export function createStubTransport(): StubTransport {
  const shipments: Array<{
    signal: KeylessTelemetrySignal;
    body: Uint8Array;
  }> = [];
  return {
    shipments,
    start() {
      return;
    },
    stop() {
      return;
    },
    flush() {
      return Promise.resolve();
    },
    export(signal, body) {
      shipments.push({ signal, body: Uint8Array.from(body) });
      return Promise.resolve(true);
    },
  };
}

export function decodeRelayImportRecords(
  transport: StubTransport
): Record<string, unknown>[] {
  const logRequestType = getOtlpRequestType(OtlpExportKind.Logs);
  const decoded: Record<string, unknown>[] = [];
  for (const shipment of transport.shipments) {
    if (shipment.signal !== KeylessTelemetrySignal.Logs) {
      continue;
    }
    const request = logRequestType.toObject(
      logRequestType.decode(shipment.body),
      { bytes: String, longs: String }
    ) as { resourceLogs?: unknown };
    for (const resourceLog of asOtlpRecordArray(request.resourceLogs)) {
      for (const scopeLog of asOtlpRecordArray(resourceLog.scopeLogs)) {
        for (const record of asOtlpRecordArray(scopeLog.logRecords)) {
          const attributes = decodeOtlpAttributes(
            asOtlpRecordArray(record.attributes)
          );
          if (attributes[TelemetryAttribute.ImportEvent] === undefined) {
            continue;
          }
          decoded.push(attributes);
        }
      }
    }
  }
  return decoded;
}

export function importerReturning(...results: ImportResult[]): Importer {
  const queue = [...results];
  return {
    importSession: () =>
      Promise.resolve(queue.shift() ?? { skipped: true, reactivated: false }),
  };
}

export function stablePendingIds(
  ...ids: string[]
): (limit: number) => Promise<string[]> {
  return (limit: number) => Promise.resolve(ids.slice(0, Math.max(1, limit)));
}

export async function startRelayRuntime(
  installationId: string
): Promise<{ runtime: DesktopOtelRuntime; transport: StubTransport }> {
  const transport = createStubTransport();
  const runtime = createDesktopOtelRuntime({
    appVersion: "9.9.9",
    env: { CLOSEDLOOP_DEPLOYMENT_ENVIRONMENT_NAME: "desktop-prod" },
    getAppInstallationId: () => installationId,
    isPackaged: false,
    telemetryTransport: transport,
  });
  await runtime.start();
  return { runtime, transport };
}
