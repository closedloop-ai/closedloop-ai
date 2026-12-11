import assert from "node:assert/strict";
import {
  DEAD_END_RETRY_ATTEMPT_MAX,
  DeadEndPhase,
  DeadEndReason,
  DeadEndRetryOutcome,
  DeadEndState,
  DeadEndTreatment,
} from "@closedloop-ai/telemetry-contract/app";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { metrics, trace } from "@opentelemetry/api";
import { logs } from "@opentelemetry/api-logs";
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
import {
  DeadEndTelemetryIpcChannel,
  registerDeadEndTelemetryIpcHandlers,
} from "../src/main/ipc/dead-end-telemetry-ipc.js";
import type { DesktopTelemetryTransport } from "../src/main/telemetry/api-otlp-telemetry-transport.js";
import {
  createDesktopOtelRuntime,
  type DesktopOtelRuntime,
} from "../src/main/telemetry/app-otel-runtime.js";
import { buildDeadEndRecord } from "../src/main/telemetry/app-otel-runtime-dead-end.js";
import {
  createDeadEndTelemetryRecorder,
  DEAD_END_RENDERER_VALUE_SETS,
} from "../src/main/telemetry/dead-end-telemetry-recorder.js";
import type {
  DeadEndRenderedTelemetryPayload,
  DeadEndSettledTelemetryPayload,
} from "../src/shared/dead-end-telemetry-contract.js";

const EXPECTED_STATES = [
  "loading",
  "unavailable",
  "not_applicable",
  "unknown",
  "true_zero",
];

const UNTRUSTED_SENDER_ERROR = /untrusted sender/;

const EXPECTED_REASONS = [
  "not_yet_synced",
  "absent",
  "fetch_failed",
  "permission_denied",
  "loading_threshold_exceeded",
  "filtered_out",
  "unclassified",
];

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

test("every dead-end state reaches the relay as a distinct value", async () => {
  const { runtime, transport } = await startRelayRuntime();
  const recorder = createDeadEndTelemetryRecorder({
    emit: (input) => runtime.emitDeadEndEvent(input),
  });

  for (const [state, reason] of [
    [DeadEndState.Loading, DeadEndReason.LoadingThresholdExceeded],
    [DeadEndState.Unavailable, DeadEndReason.FetchFailed],
    [DeadEndState.NotApplicable, DeadEndReason.FilteredOut],
    [DeadEndState.Unknown, DeadEndReason.Unclassified],
    [DeadEndState.TrueZero, DeadEndReason.Absent],
  ] as const) {
    assert.equal(recorder.record(payload({ state, reason })), true);
  }
  await runtime.flush();

  const records = decodeRelayDeadEndRecords(transport);
  const shippedStates = records.map(
    (record) => record[TelemetryAttribute.DeadEndState]
  );
  assert.deepEqual(shippedStates, EXPECTED_STATES);
  assert.equal(new Set(shippedStates).size, 5);
  assert.deepEqual(
    records.map((record) => record[TelemetryAttribute.DeadEndReason]),
    [
      DeadEndReason.LoadingThresholdExceeded,
      DeadEndReason.FetchFailed,
      DeadEndReason.FilteredOut,
      DeadEndReason.Unclassified,
      DeadEndReason.Absent,
    ]
  );
});

test("a retry attempt and its outcome both reach the relay", async () => {
  const { runtime, transport } = await startRelayRuntime();
  const recorder = createDeadEndTelemetryRecorder({
    emit: (input) => runtime.emitDeadEndEvent(input),
  });

  recorder.record(
    payload({ phase: DeadEndPhase.RetryAttempted, retryAttempt: 1 })
  );
  recorder.record(
    settledPayload({
      retryAttempt: 1,
      retryOutcome: DeadEndRetryOutcome.StillDeadEnd,
    })
  );
  recorder.record(
    settledPayload({
      retryAttempt: 2,
      retryOutcome: DeadEndRetryOutcome.Recovered,
    })
  );
  await runtime.flush();

  const records = decodeRelayDeadEndRecords(transport);
  assert.deepEqual(
    records.map((record) => [
      record[TelemetryAttribute.DeadEndPhase],
      record[TelemetryAttribute.DeadEndRetryAttempt],
      record[TelemetryAttribute.DeadEndRetryOutcome],
    ]),
    [
      [DeadEndPhase.RetryAttempted, 1, undefined],
      [DeadEndPhase.RetrySettled, 1, DeadEndRetryOutcome.StillDeadEnd],
      [DeadEndPhase.RetrySettled, 2, DeadEndRetryOutcome.Recovered],
    ]
  );
});

test("the retry outcome is omitted on a record that is not a settled retry", () => {
  const record = buildDeadEndRecord({
    ...deadEndInput(),
    phase: DeadEndPhase.Rendered,
    retryOutcome: DeadEndRetryOutcome.Recovered,
  });

  assert.equal(
    TelemetryAttribute.DeadEndRetryOutcome in record.attributes,
    false
  );
});

test("the IPC boundary rejects the two phase/outcome combinations that cannot reconcile", () => {
  const emitted: unknown[] = [];
  const recorder = createDeadEndTelemetryRecorder({
    emit: (input) => {
      emitted.push(input);
      return true;
    },
  });

  assert.equal(
    recorder.record({ ...deadEndInput(), phase: DeadEndPhase.RetrySettled }),
    false,
    "a settled retry with no outcome must not be emitted incomplete"
  );
  for (const phase of [DeadEndPhase.Rendered, DeadEndPhase.RetryAttempted]) {
    assert.equal(
      recorder.record({
        ...deadEndInput(),
        phase,
        retryOutcome: DeadEndRetryOutcome.Recovered,
      }),
      false,
      `an outcome on ${phase} must be rejected, not silently dropped`
    );
  }
  assert.deepEqual(emitted, []);

  assert.equal(recorder.record(payload({})), true);
  assert.equal(
    recorder.record(
      settledPayload({ retryOutcome: DeadEndRetryOutcome.Recovered })
    ),
    true
  );
  assert.equal(emitted.length, 2);
});

test("a status is carried when one was received and omitted when none was", () => {
  assert.equal(
    buildDeadEndRecord({ ...deadEndInput(), httpStatus: 503 }).attributes[
      TelemetryAttribute.HttpResponseStatusCode
    ],
    503
  );
  for (const httpStatus of [undefined, 0, 42, 600, Number.NaN]) {
    assert.equal(
      TelemetryAttribute.HttpResponseStatusCode in
        buildDeadEndRecord({ ...deadEndInput(), httpStatus }).attributes,
      false,
      `status ${String(httpStatus)} must not be reported as a response`
    );
  }
});

test("the retry count is clamped at both ends rather than forwarded", () => {
  for (const [retryAttempt, expected] of [
    [-1, 0],
    [0, 0],
    [3, 3],
    [DEAD_END_RETRY_ATTEMPT_MAX + 100, DEAD_END_RETRY_ATTEMPT_MAX],
    [Number.NaN, 0],
  ] as const) {
    assert.equal(
      buildDeadEndRecord({ ...deadEndInput(), retryAttempt }).attributes[
        TelemetryAttribute.DeadEndRetryAttempt
      ],
      expected
    );
  }
});

test("no session id, name, transcript text, or path can ride a dead-end record", () => {
  const recorder = createDeadEndTelemetryRecorder({
    emit: () => {
      assert.fail("a payload carrying user content must never be emitted");
    },
  });
  const smuggled: unknown[] = [
    { ...deadEndInput(), sessionId: "ses_01H8XABCDEF" },
    { ...deadEndInput(), sessionName: "Refactor the billing service" },
    { ...deadEndInput(), transcriptPath: "/Users/example/.claude/projects" },
    { ...deadEndInput(), url: "https://app.closedloop.ai/acme/sessions/ses_1" },
    { ...deadEndInput(), treatment: "ses_01H8XABCDEF" },
    { ...deadEndInput(), reason: "Refactor the billing service" },
    { ...deadEndInput(), state: "/Users/example/Library/Application Support" },
  ];

  for (const candidate of smuggled) {
    assert.equal(
      recorder.record(candidate),
      false,
      `payload must be rejected: ${JSON.stringify(candidate)}`
    );
  }

  let emitted = 0;
  const workingRecorder = createDeadEndTelemetryRecorder({
    emit: () => {
      emitted += 1;
      return true;
    },
  });
  assert.equal(workingRecorder.record(payload({})), true);
  assert.equal(emitted, 1);
});

test("a malformed payload is dropped without burning the emission cap", () => {
  let emitted = 0;
  const recorder = createDeadEndTelemetryRecorder({
    emit: () => {
      emitted += 1;
      return true;
    },
    maxRecords: 2,
  });

  for (const bad of [
    null,
    undefined,
    "rendered",
    7,
    {},
    { phase: "rendered" },
  ]) {
    assert.equal(recorder.record(bad), false);
  }
  assert.equal(recorder.record(payload({})), true);
  assert.equal(recorder.record(payload({})), true);
  assert.equal(recorder.record(payload({})), false, "cap must hold");
  assert.equal(emitted, 2);
});

test("a record the runtime silently drops is reported as not taken", async () => {
  const transport = createStubTransport();
  const unstartedRuntime = createDesktopOtelRuntime({
    appVersion: "9.9.9",
    env: { CLOSEDLOOP_DEPLOYMENT_ENVIRONMENT_NAME: "desktop-prod" },
    getAppInstallationId: () => "install_dead_end",
    isPackaged: false,
    telemetryTransport: transport,
  });
  activeRuntime = unstartedRuntime;
  const recorder = createDeadEndTelemetryRecorder({
    emit: (input) => unstartedRuntime.emitDeadEndEvent(input),
    maxRecords: 2,
  });

  assert.equal(recorder.record(payload({})), false);
  assert.equal(recorder.record(payload({})), false);
  assert.equal(recorder.record(payload({})), false);
  assert.equal(transport.shipments.length, 0);

  await unstartedRuntime.start();
  assert.equal(recorder.record(payload({})), true);
  assert.equal(recorder.record(payload({})), true);
  assert.equal(recorder.record(payload({})), false, "cap must hold");
});

test("the contract and the renderer's Zod-free copies name exactly the same values", () => {
  for (const [name, [rendererSet, contractSet]] of Object.entries(
    DEAD_END_RENDERER_VALUE_SETS
  )) {
    assert.deepEqual(
      new Set(Object.values(rendererSet)),
      new Set(Object.values(contractSet)),
      `${name} vocabularies must be exactly equal`
    );
  }
  assert.deepEqual(
    Object.values(DeadEndState).toSorted(),
    EXPECTED_STATES.toSorted()
  );
  assert.deepEqual(
    Object.values(DeadEndReason).toSorted(),
    EXPECTED_REASONS.toSorted()
  );
});

test("the production IPC handler invokes the recorder behind a trusted-sender gate", () => {
  const handlers = new Map<
    string,
    (event: unknown, ...args: unknown[]) => unknown
  >();
  const recorded: unknown[] = [];
  registerDeadEndTelemetryIpcHandlers(
    {
      handle: (channel, listener) => {
        handlers.set(channel, listener);
      },
    },
    {
      isTrustedSender: (sender) => sender === "trusted",
      recordDeadEndTelemetry: (value) => {
        recorded.push(value);
        return true;
      },
    }
  );

  const handler = handlers.get(DeadEndTelemetryIpcChannel.RecordDeadEnd);
  assert.ok(handler, "the dead-end channel must be registered");

  assert.throws(
    () => handler({ sender: "hostile" }, payload({})),
    UNTRUSTED_SENDER_ERROR
  );
  assert.deepEqual(recorded, []);

  assert.deepEqual(handler({ sender: "trusted" }, payload({})), { ok: true });
  assert.deepEqual(recorded, [payload({})]);
});

test("the handler reports a rejected record as not taken, never a flat ok", () => {
  const handlers = new Map<
    string,
    (event: unknown, ...args: unknown[]) => unknown
  >();
  registerDeadEndTelemetryIpcHandlers(
    {
      handle: (channel, listener) => {
        handlers.set(channel, listener);
      },
    },
    { isTrustedSender: () => true }
  );

  const handler = handlers.get(DeadEndTelemetryIpcChannel.RecordDeadEnd);
  assert.deepEqual(handler?.({ sender: "trusted" }, payload({})), {
    ok: false,
  });
});

function deadEndInput() {
  return {
    treatment: DeadEndTreatment.SessionsListUnavailable,
    phase: DeadEndPhase.Rendered,
    state: DeadEndState.Unavailable,
    reason: DeadEndReason.FetchFailed,
    retryOffered: true,
    retryAttempt: 0,
  };
}

function payload(
  overrides: Partial<Omit<DeadEndRenderedTelemetryPayload, "retryOutcome">> = {}
): DeadEndRenderedTelemetryPayload {
  return { ...deadEndInput(), ...overrides };
}

function settledPayload(
  overrides: Partial<Omit<DeadEndSettledTelemetryPayload, "phase">> & {
    retryOutcome: DeadEndRetryOutcome;
  }
): DeadEndSettledTelemetryPayload {
  return {
    ...deadEndInput(),
    ...overrides,
    phase: DeadEndPhase.RetrySettled,
  };
}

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

function decodeRelayDeadEndRecords(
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
          if (attributes[TelemetryAttribute.DeadEndTreatment] === undefined) {
            continue;
          }
          decoded.push(attributes);
        }
      }
    }
  }
  return decoded;
}

async function startRelayRuntime(): Promise<{
  runtime: DesktopOtelRuntime;
  transport: StubTransport;
}> {
  const transport = createStubTransport();
  const runtime = createDesktopOtelRuntime({
    appVersion: "9.9.9",
    env: { CLOSEDLOOP_DEPLOYMENT_ENVIRONMENT_NAME: "desktop-prod" },
    getAppInstallationId: () => "install_dead_end",
    isPackaged: false,
    telemetryTransport: transport,
  });
  activeRuntime = runtime;
  await runtime.start();
  return { runtime, transport };
}
