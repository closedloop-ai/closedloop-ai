import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  getOtlpRequestType,
  OtlpExportKind,
} from "@repo/shared-platform/otlp/proto-descriptor";
import { openSqliteAgentDatabase } from "../../src/main/database/sqlite.js";
import { ClaudeCodeOtelAttributeKey } from "../../src/main/otel/claude-code-otel-attributes.js";
import { ClaudeCodeOtelEventName } from "../../src/main/otel/claude-code-otel-log-signals.js";
import type { ClaudeCodeOtelTableName } from "../../src/main/otel/claude-code-otel-signal-contract.js";
import type { ClaudeCodeOtelPersistenceSummary } from "../../src/main/otel/claude-code-persistence.js";
import {
  type NormalizedOtlpExport,
  OtlpHarness,
  OtlpHttpReceiver,
} from "../../src/main/telemetry/otlp-http-receiver.js";
import { DEFAULT_OTLP_RECEIVER_HOST } from "../../src/main/telemetry/otlp-receiver-state.js";
import { createOtlpExportCallbacks } from "../../src/main/telemetry/otlp-receiver-wiring.js";

export const NOW = "2026-06-18T19:30:00.000Z";
export const SESSION_ID = "claude-otel-wired-session";
export const MODEL = "claude-sonnet-4-5";
export const TOOL_NAME = "Bash";
export const SERVICE_NAME = "claude-code";
export const COST_OBSERVED_AT = "2026-06-18T19:00:00.000Z";
export const API_REQUEST_AT = "2026-06-18T19:00:05.000Z";
export const API_REQUEST_DURATION_MS = 2500;
export const API_REQUEST_STARTED_AT = "2026-06-18T19:00:02.500Z";
export const TOOL_DECISION_AT = "2026-06-18T19:00:07.000Z";
export const PROTOBUF_CONTENT_TYPE = "application/x-protobuf";
export const PERSIST_DEADLINE_MS = 15_000;

export const CONTENT_SENTINEL = "SENSITIVE-PROMPT-TEXT-DO-NOT-PERSIST";

export type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;
export type SideTable = Exclude<
  ClaudeCodeOtelTableName,
  typeof ClaudeCodeOtelTableName.TokenUsage
>;
export type OtlpAttributeValue = string | number | boolean;

export type WiredReceiver = {
  receiver: OtlpHttpReceiver;
  port: number;
  settled: (batches: number) => Promise<void>;
  persistCalls: () => number;
  gateReads: () => number;
  summaries: () => readonly ClaudeCodeOtelPersistenceSummary[];
  dropsRecorded: (count: number) => Promise<void>;
};

export async function startWiredReceiver(
  db: SqliteDb,
  captureEnabled = true
): Promise<WiredReceiver> {
  let completed = 0;
  let invoked = 0;
  let gateReads = 0;
  let dropsWritten = 0;
  const summaries: ClaudeCodeOtelPersistenceSummary[] = [];
  const waiters: (() => void)[] = [];
  const dropWaiters: (() => void)[] = [];
  const receiver = new OtlpHttpReceiver({
    port: 0,
    log: () => {},
    onBindError: (reason) => {
      throw new Error(`OTLP receiver failed to bind: ${reason}`);
    },
    ...createOtlpExportCallbacks({
      log: () => {},
      isClaudeCaptureEnabled: () => {
        gateReads += 1;
        return captureEnabled;
      },
      persistClaudeSignals: async (signals) => {
        invoked += 1;
        try {
          const summary = await db.claudeCodeOtel.persistSignals(signals);
          summaries.push(summary);
          return summary;
        } finally {
          completed += 1;
          for (const resolve of waiters.splice(0)) {
            resolve();
          }
        }
      },
      recordSignalDrop: (input) => {
        const written = db.claudeCodeOtel.recordSignalDrop(input);
        written.finally(() => {
          dropsWritten += 1;
          for (const resolve of dropWaiters.splice(0)) {
            resolve();
          }
        });
      },
    }),
  });
  const state = await receiver.start();
  if (!state.available) {
    throw new Error(`OTLP receiver unavailable: ${state.reason}`);
  }
  return {
    receiver,
    port: state.port,
    persistCalls: () => invoked,
    gateReads: () => gateReads,
    summaries: () => summaries,
    settled: async (batches: number) => {
      while (completed < batches) {
        await withDeadline(
          new Promise<void>((resolve) => waiters.push(resolve)),
          `no Claude Code OTel batch reached persistence (${completed}/${batches})`
        );
      }
    },
    dropsRecorded: async (count: number) => {
      while (dropsWritten < count) {
        await withDeadline(
          new Promise<void>((resolve) => dropWaiters.push(resolve)),
          `no Claude Code OTel drop reached the counter (${dropsWritten}/${count})`
        );
      }
    },
  };
}

export function withDeadline(
  promise: Promise<void>,
  message: string
): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<void>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error(message)), PERSIST_DEADLINE_MS);
  });
  return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

export function apiRequestAttributesFor(
  model: string
): Record<string, OtlpAttributeValue> {
  return {
    [ClaudeCodeOtelAttributeKey.EventName]: ClaudeCodeOtelEventName.ApiRequest,
    [ClaudeCodeOtelAttributeKey.EventTimestamp]: API_REQUEST_AT,
    [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
    [ClaudeCodeOtelAttributeKey.Model]: model,
    [ClaudeCodeOtelAttributeKey.CostUsd]: 1.75,
    [ClaudeCodeOtelAttributeKey.DurationMs]: API_REQUEST_DURATION_MS,
  };
}

export function claudeLogExportOf(body: Buffer): NormalizedOtlpExport {
  return {
    kind: OtlpExportKind.Logs,
    harness: OtlpHarness.Claude,
    resourceAttributes: [],
    metricNames: [],
    logSummaries: [],
    spanSummaries: [],
    decodedPayload: decodePayload(OtlpExportKind.Logs, body),
  };
}

export function claudeTraceExportOf(body: Buffer): NormalizedOtlpExport {
  return {
    kind: OtlpExportKind.Traces,
    harness: OtlpHarness.Claude,
    resourceAttributes: [],
    metricNames: [],
    logSummaries: [],
    spanSummaries: [],
    decodedPayload: decodePayload(OtlpExportKind.Traces, body),
  };
}

export function claudeMetricExportOf(body: Buffer): NormalizedOtlpExport {
  return {
    kind: OtlpExportKind.Metrics,
    harness: OtlpHarness.Claude,
    resourceAttributes: [],
    metricNames: [],
    logSummaries: [],
    spanSummaries: [],
    decodedPayload: decodePayload(OtlpExportKind.Metrics, body),
  };
}

export type CounterPoint = {
  value: number;
  observedAt: string;
  attributes: Record<string, OtlpAttributeValue>;
  forceDouble?: boolean;
};

export function encodeCounterPoints(
  metricName: string,
  points: CounterPoint[],
  aggregationTemporality: number
): Buffer {
  return encodePayload(OtlpExportKind.Metrics, {
    resourceMetrics: [
      {
        resource: { attributes: encodeAttributes(resourceAttributes()) },
        scopeMetrics: [
          {
            metrics: [
              {
                name: metricName,
                sum: {
                  isMonotonic: true,
                  aggregationTemporality,
                  dataPoints: points.map((point) => ({
                    timeUnixNano: unixNano(point.observedAt),
                    ...(Number.isInteger(point.value) && !point.forceDouble
                      ? { asInt: point.value }
                      : { asDouble: point.value }),
                    attributes: encodeAttributes(point.attributes),
                  })),
                },
              },
            ],
          },
        ],
      },
    ],
  });
}

export function encodeSpans(spans: object[]): Buffer {
  return encodePayload(OtlpExportKind.Traces, {
    resourceSpans: [
      {
        resource: { attributes: encodeAttributes(resourceAttributes()) },
        scopeSpans: [{ spans }],
      },
    ],
  });
}

export function encodeLogRecords(logRecords: object[]): Buffer {
  return encodePayload(OtlpExportKind.Logs, {
    resourceLogs: [
      {
        resource: { attributes: encodeAttributes(resourceAttributes()) },
        scopeLogs: [{ logRecords }],
      },
    ],
  });
}

export function resourceAttributes(): Record<string, OtlpAttributeValue> {
  return { "service.name": SERVICE_NAME };
}

export function encodePayload(kind: OtlpExportKind, payload: object): Buffer {
  const type = getOtlpRequestType(kind);
  return Buffer.from(type.encode(type.create(payload)).finish());
}

export function decodePayload(
  kind: OtlpExportKind,
  buffer: Buffer
): Record<string, unknown> {
  const type = getOtlpRequestType(kind);
  return type.toObject(type.decode(buffer), {
    bytes: Buffer,
    longs: String,
    defaults: false,
  }) as Record<string, unknown>;
}

export function encodeAttributes(
  attributes: Record<string, OtlpAttributeValue>
) {
  return Object.entries(attributes).map(([key, value]) => ({
    key,
    value: anyValueFor(value),
  }));
}

export function anyValueFor(
  value: OtlpAttributeValue
): Record<string, unknown> {
  if (typeof value === "string") {
    return { stringValue: value };
  }
  if (typeof value === "boolean") {
    return { boolValue: value };
  }
  return Number.isInteger(value) ? { intValue: value } : { doubleValue: value };
}

export function unixNano(iso: string): string {
  return (BigInt(Date.parse(iso)) * 1_000_000n).toString();
}

export async function openTestDatabase(): Promise<{
  db: SqliteDb;
  cleanup: () => Promise<void>;
}> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "claude-otel-wired-"));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.pgdata"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  return {
    db,
    cleanup: async () => {
      await db.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

export async function seedSession(db: SqliteDb): Promise<void> {
  await db.run(
    `INSERT INTO sessions (id, status, started_at, updated_at, harness, billing_mode)
     VALUES ($1, 'completed', $2, $2, 'claude', 'metered_api')`,
    SESSION_ID,
    "2026-06-18T18:00:00.000Z"
  );
}

export async function selectRows(
  db: SqliteDb,
  tableName: SideTable
): Promise<Record<string, unknown>[]> {
  return await db.prisma.client.$queryRawUnsafe<Record<string, unknown>[]>(
    `SELECT * FROM ${tableName} ORDER BY id ASC`
  );
}

export async function countRows(
  db: SqliteDb,
  tableName: SideTable
): Promise<number> {
  const rows = await db.prisma.client.$queryRawUnsafe<{ count: number }[]>(
    `SELECT COUNT(*) as count FROM ${tableName}`
  );
  return Number(rows[0]?.count ?? 0);
}

export function postOtlp(
  port: number,
  pathname: string,
  body: Buffer
): Promise<{ status: number }> {
  return new Promise((resolve, reject) => {
    const request = http.request(
      {
        hostname: DEFAULT_OTLP_RECEIVER_HOST,
        port,
        path: pathname,
        method: "POST",
        headers: {
          "Content-Length": body.length,
          "Content-Type": PROTOBUF_CONTENT_TYPE,
        },
      },
      (response) => {
        response.resume();
        response.on("end", () => resolve({ status: response.statusCode ?? 0 }));
      }
    );
    request.on("error", reject);
    request.end(body);
  });
}
