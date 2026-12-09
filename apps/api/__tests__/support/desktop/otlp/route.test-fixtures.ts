import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { DesktopClientAttributionHeader } from "@repo/api/src/types/desktop-client-attribution";
import {
  KEYLESS_TELEMETRY_API_ROUTE_PREFIX,
  KEYLESS_TELEMETRY_CONTENT_TYPE,
  KeylessTelemetrySignal,
} from "@repo/shared-platform/keyless-telemetry";
import {
  asOtlpRecord,
  asOtlpRecordArray,
  decodeOtlpAttributes,
  walkOtlpTraceSpans,
} from "@repo/shared-platform/otlp/decode-utilities";
import {
  decodeOtlpTraceExportRequest,
  encodeOtlpTraceExportRequest,
} from "@repo/shared-platform/otlp/trace-export-codec";

export const INSTALL_ID = "2f1c8f8e-3b7a-4c1d-9e2f-5a6b7c8d9e0f";
export const NOT_ALLOWED_KEY = "prompt.text";
export const OPAQUE_BODY = new Uint8Array([10, 3, 1, 2, 3, 0, 255]);

export function stringAttribute(
  key: string,
  value: string
): Record<string, unknown> {
  return { key, value: { stringValue: value } };
}

export function span(
  spanId: string,
  name: string,
  attributes: Record<string, unknown>[],
  events: Record<string, unknown>[] = []
): Record<string, unknown> {
  return {
    traceId: Buffer.from("0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a", "hex"),
    spanId: Buffer.from(spanId, "hex"),
    name,
    startTimeUnixNano: "1763000000000000000",
    endTimeUnixNano: "1763000001000000000",
    attributes,
    events,
  };
}

export function genAiSpan(
  spanId: string,
  name: string
): Record<string, unknown> {
  return span(
    spanId,
    name,
    [
      stringAttribute(TelemetryAttribute.GenAiRequestModel, "claude-sonnet"),
      {
        key: TelemetryAttribute.GenAiUsageInputTokens,
        value: { intValue: "12" },
      },
      stringAttribute(TelemetryAttribute.UserId, "user-1"),
      stringAttribute(NOT_ALLOWED_KEY, "span secret"),
    ],
    [
      {
        name: "retry",
        timeUnixNano: "1763000000500000000",
        attributes: [
          stringAttribute(TelemetryAttribute.ErrorType, "overloaded"),
          stringAttribute(NOT_ALLOWED_KEY, "event secret"),
        ],
      },
    ]
  );
}

export function traceExport(
  spans: Record<string, unknown>[],
  resourceAttributes: Record<string, unknown>[] = [
    stringAttribute(TelemetryAttribute.AppInstallationId, INSTALL_ID),
  ]
): Uint8Array<ArrayBuffer> {
  return new Uint8Array(
    encodeOtlpTraceExportRequest({
      resourceSpans: [
        {
          resource: { attributes: resourceAttributes },
          scopeSpans: [{ scope: { name: "cl-desktop" }, spans }],
        },
      ],
    })
  );
}

export function decodeForwarded(init: RequestInit): {
  resourceAttributes: Record<string, unknown>;
  spans: Record<string, unknown>[];
} {
  const request = decodeOtlpTraceExportRequest(
    new Uint8Array(init.body as Uint8Array)
  );
  const resourceSpans = asOtlpRecordArray(request.resourceSpans);
  return {
    resourceAttributes: decodeOtlpAttributes(
      asOtlpRecordArray(asOtlpRecord(resourceSpans[0]?.resource).attributes)
    ),
    spans: walkOtlpTraceSpans(resourceSpans).map((forwarded) => ({
      name: forwarded.name,
      attributes: decodeOtlpAttributes(asOtlpRecordArray(forwarded.attributes)),
      eventAttributes: asOtlpRecordArray(forwarded.events).map((event) =>
        decodeOtlpAttributes(asOtlpRecordArray(event.attributes))
      ),
    })),
  };
}

export function exportRequest(
  signal: string,
  options: {
    body?: Uint8Array<ArrayBuffer>;
    contentType?: string;
    installId?: string | null;
  } = {}
): [Request, { params: Promise<{ signal: string }> }] {
  const headers: Record<string, string> = {
    "content-type": options.contentType ?? KEYLESS_TELEMETRY_CONTENT_TYPE,
  };
  const installId =
    options.installId === undefined ? INSTALL_ID : options.installId;
  if (installId !== null) {
    headers[DesktopClientAttributionHeader.InstallationId] = installId;
  }
  return [
    new Request(
      `https://api.closedloop.ai${KEYLESS_TELEMETRY_API_ROUTE_PREFIX}/v1/${signal}`,
      { method: "POST", headers, body: options.body ?? OPAQUE_BODY }
    ),
    { params: Promise.resolve({ signal }) },
  ];
}

export function streamedExportRequest(
  bytes: Uint8Array,
  contentLength: number
): [Request, { params: Promise<{ signal: string }> }] {
  const [request, context] = exportRequest(KeylessTelemetrySignal.Traces);
  const headers = new Headers(request.headers);
  headers.set("content-length", String(contentLength));
  return [
    new Request(request.url, {
      method: "POST",
      headers,
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(bytes);
          controller.close();
        },
      }),
      duplex: "half",
    } as RequestInit),
    context,
  ];
}
