import assert from "node:assert/strict";
import {
  OnboardingConsentLevel,
  OnboardingEvent,
  OnboardingStep,
} from "@closedloop-ai/telemetry-contract/app";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { metrics, trace } from "@opentelemetry/api";
import { logs } from "@opentelemetry/api-logs";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { KeylessTelemetrySignal } from "@repo/shared-platform/keyless-telemetry";
import {
  asOtlpRecordArray,
  decodeOtlpAttributes,
} from "@repo/shared-platform/otlp/decode-utilities";
import {
  getOtlpRequestType,
  OtlpExportKind,
} from "@repo/shared-platform/otlp/proto-descriptor";
import { afterEach, test } from "vitest";
import type { DesktopTelemetryTransport } from "../src/main/telemetry/api-otlp-telemetry-transport.js";
import {
  type CreateDesktopOtelRuntimeOptions,
  createDesktopOtelRuntime,
  type DesktopOtelRuntime,
} from "../src/main/telemetry/app-otel-runtime.js";
import { DesktopAppOperatingMode } from "../src/main/telemetry/app-otel-runtime-lifecycle.js";

type StubTransport = DesktopTelemetryTransport & {
  shipments: Array<{ signal: KeylessTelemetrySignal; body: Uint8Array }>;
};

let activeRuntime: DesktopOtelRuntime | null = null;

afterEach(async () => {
  await activeRuntime?.shutdown();
  activeRuntime = null;
  trace.disable();
  metrics.disable();
  logs.disable();
});

function createStubTransport(): StubTransport {
  const shipments: Array<{
    signal: KeylessTelemetrySignal;
    body: Uint8Array;
  }> = [];
  return {
    shipments,
    start() {},
    stop() {},
    flush() {
      return Promise.resolve();
    },
    export(signal, body) {
      shipments.push({ signal, body: Uint8Array.from(body) });
      return Promise.resolve(true);
    },
  };
}

function decodeRelayOnboardingRecords(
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
          if (attributes[TelemetryAttribute.OnboardingEvent] === undefined) {
            continue;
          }
          decoded.push(attributes);
        }
      }
    }
  }
  return decoded;
}

async function startRelayRuntime(
  organization: Pick<
    CreateDesktopOtelRuntimeOptions,
    "getOperatingMode" | "getOrganizationId"
  > = {}
): Promise<{
  runtime: DesktopOtelRuntime;
  transport: StubTransport;
}> {
  const transport = createStubTransport();
  const runtime = createDesktopOtelRuntime({
    appVersion: "9.9.9",
    env: { CLOSEDLOOP_DEPLOYMENT_ENVIRONMENT_NAME: "desktop-prod" },
    getAppInstallationId: () => "install_onboarding",
    isPackaged: false,
    telemetryTransport: transport,
    ...organization,
  });
  activeRuntime = runtime;
  await runtime.start();
  return { runtime, transport };
}

test("no organization id rides an onboarding record", async () => {
  const { runtime, transport } = await startRelayRuntime({
    getOperatingMode: () => DesktopAppOperatingMode.Multiplayer,
    getOrganizationId: () => "org_0123456789abcdef",
  });

  runtime.emitOnboardingEvent({
    step: OnboardingStep.Setup,
    event: OnboardingEvent.ConsentRecorded,
    consentLevel: OnboardingConsentLevel.Full,
  });
  await runtime.flush();

  const [record] = decodeRelayOnboardingRecords(transport);
  assert.ok(record, "expected one onboarding record on the relay");
  assert.equal(record[TelemetryAttribute.AppOrganizationId], undefined);
  assert.equal(record[TelemetryAttribute.OnboardingStep], OnboardingStep.Setup);
});

test("consent level is attached only to a consent decision", async () => {
  const { runtime, transport } = await startRelayRuntime();

  runtime.emitOnboardingEvent({
    step: OnboardingStep.Setup,
    event: OnboardingEvent.Abandoned,
    consentLevel: OnboardingConsentLevel.Full,
  });
  await runtime.flush();

  const [record] = decodeRelayOnboardingRecords(transport);
  assert.equal(record?.[TelemetryAttribute.OnboardingConsentLevel], undefined);
  assert.equal(
    record?.[TelemetryAttribute.OnboardingEvent],
    OnboardingEvent.Abandoned
  );
});

test("the consent-level set covers every canonical DataSyncLevel", () => {
  assert.deepEqual(
    Object.values(OnboardingConsentLevel).filter(
      (level) => level !== OnboardingConsentLevel.Unknown
    ),
    Object.values(DataSyncLevel)
  );
});
