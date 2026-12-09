import path from "node:path";
import { TelemetryAttribute } from "@closedloop-ai/telemetry-contract/attributes";
import { log } from "@repo/observability/log";
import {
  KEYLESS_TELEMETRY_API_ROUTE_PREFIX,
  KEYLESS_TELEMETRY_COLLECTOR_TIMEOUT_MS,
  KEYLESS_TELEMETRY_CONTENT_TYPE,
  KEYLESS_TELEMETRY_MAX_BODY_BYTES,
  KEYLESS_TELEMETRY_RETRY_AFTER_SECONDS,
  KeylessTelemetryRejectionReason,
  KeylessTelemetrySignal,
} from "@repo/shared-platform/keyless-telemetry";
import {
  POSTHOG_AI_OTLP_TRACES_URL,
  POSTHOG_DISTINCT_ID_ATTRIBUTE,
} from "@repo/shared-platform/otlp/posthog-product-signals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeForwarded,
  exportRequest,
  genAiSpan,
  INSTALL_ID,
  NOT_ALLOWED_KEY,
  OPAQUE_BODY,
  span,
  streamedExportRequest,
  stringAttribute,
  traceExport,
} from "@/__tests__/support/desktop/otlp/route.test-fixtures";
import { DesktopOtlpDeploymentEnvironment } from "@/lib/desktop-otlp-deployment-environment";

const mocks = vi.hoisted(() => ({
  env: {} as Record<string, string | undefined>,
}));

vi.mock("@/env", () => ({ env: mocks.env }));

import {
  DESKTOP_OTLP_EXPORT_MEASURED_EVENT,
  DESKTOP_OTLP_INSTALL_BUDGET_PER_WINDOW,
  DESKTOP_OTLP_POSTHOG_TOKEN_REFUSED_EVENT,
  desktopOtlpInstallBudget,
} from "./handler";
import { POST } from "./route";

const POSTHOG_TOKEN = "phc_test_project_token";
const DEPLOYMENT_ENVIRONMENT = DesktopOtlpDeploymentEnvironment.Stage;
const OTHER_INSTALL_ID = "8d0e6b2a-1c3f-4a5b-8c7d-9e0f1a2b3c4d";
const GENAI_SPAN_NAME = "chat claude-sonnet";
const OTHER_SPAN_NAME = "ipc.list";
const GENAI_SPAN_ID = "0101010101010101";

const GENAI_TRACE_BODY = traceExport([
  genAiSpan(GENAI_SPAN_ID, GENAI_SPAN_NAME),
]);
const NON_GENAI_TRACE_BODY = traceExport([
  span("0202020202020202", OTHER_SPAN_NAME, []),
]);
const UNKNOWN_FIELD_99 = new Uint8Array([0x98, 0x06, 0x01]);

const fetchMock = vi.fn((_url: string, _init: RequestInit) =>
  Promise.resolve(new Response("", { status: 200 }))
);

describe("POST /desktop/otlp/v1/[signal] (ISS-12211, ISS-14040)", () => {
  let info: ReturnType<typeof vi.spyOn>;
  let warn: ReturnType<typeof vi.spyOn>;
  let error: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mocks.env.DESKTOP_OTLP_POSTHOG_TOKEN = POSTHOG_TOKEN;
    mocks.env.DESKTOP_OTLP_DEPLOYMENT_ENVIRONMENT = DEPLOYMENT_ENVIRONMENT;
    fetchMock.mockClear();
    vi.stubGlobal("fetch", fetchMock);
    desktopOtlpInstallBudget.clear();
    info = vi.spyOn(log, "info").mockImplementation(() => undefined);
    warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    error = vi.spyOn(log, "error").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends only the GenAI spans of a mixed batch to PostHog, redacted and keyed to the install", async () => {
    const body = traceExport(
      [
        genAiSpan(GENAI_SPAN_ID, GENAI_SPAN_NAME),
        span("0303030303030303", OTHER_SPAN_NAME, [
          stringAttribute(TelemetryAttribute.IpcOperation, "list"),
        ]),
      ],
      [
        stringAttribute(TelemetryAttribute.AppInstallationId, INSTALL_ID),
        stringAttribute(TelemetryAttribute.UserId, "user-1"),
        stringAttribute(NOT_ALLOWED_KEY, "resource secret"),
        stringAttribute(
          TelemetryAttribute.DeploymentEnvironmentName,
          "spoofed"
        ),
      ]
    );

    const response = await POST(
      ...exportRequest(KeylessTelemetrySignal.Traces, { body })
    );

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(POSTHOG_AI_OTLP_TRACES_URL);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({
      authorization: `Bearer ${POSTHOG_TOKEN}`,
      "content-type": KEYLESS_TELEMETRY_CONTENT_TYPE,
    });
    const sent = decodeForwarded(init);
    expect(sent.resourceAttributes).toEqual({
      [TelemetryAttribute.AppInstallationId]: INSTALL_ID,
      [TelemetryAttribute.DeploymentEnvironmentName]: DEPLOYMENT_ENVIRONMENT,
      [POSTHOG_DISTINCT_ID_ATTRIBUTE]: INSTALL_ID,
    });
    expect(sent.spans).toEqual([
      {
        name: GENAI_SPAN_NAME,
        attributes: {
          [TelemetryAttribute.GenAiRequestModel]: "claude-sonnet",
          [TelemetryAttribute.GenAiUsageInputTokens]: 12,
        },
        eventAttributes: [{ [TelemetryAttribute.ErrorType]: "overloaded" }],
      },
    ]);
  });

  it.each([KeylessTelemetrySignal.Metrics, KeylessTelemetrySignal.Logs])(
    "accepts a %s batch and sends nothing on",
    async (signal) => {
      const response = await POST(...exportRequest(signal));

      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        data: { accepted: true },
      });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(info).toHaveBeenCalledWith(DESKTOP_OTLP_EXPORT_MEASURED_EVENT, {
        signal,
        wireBytes: OPAQUE_BODY.byteLength,
      });
    }
  );

  it("accepts a traces batch with no GenAI span and sends nothing on", async () => {
    const response = await POST(
      ...exportRequest(KeylessTelemetrySignal.Traces, {
        body: NON_GENAI_TRACE_BODY,
      })
    );

    expect(response.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards a batch from a newer client carrying a field this codec does not know", async () => {
    const body = new Uint8Array([...GENAI_TRACE_BODY, ...UNKNOWN_FIELD_99]);

    const response = await POST(
      ...exportRequest(KeylessTelemetrySignal.Traces, { body })
    );

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(decodeForwarded(fetchMock.mock.calls[0][1]).spans).toHaveLength(1);
  });

  it("refuses a traces body that is not an OTLP export with 400 otlp_rejected", async () => {
    const response = await POST(
      ...exportRequest(KeylessTelemetrySignal.Traces, { body: OPAQUE_BODY })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: KeylessTelemetryRejectionReason.OtlpRejected,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is served at the path the desktop transport posts to", () => {
    const appRoot = path.join(import.meta.dirname, "..", "..", "..", "..");
    const servedAt = `/${path.relative(appRoot, import.meta.dirname)}`;

    expect(servedAt).toBe(`${KEYLESS_TELEMETRY_API_ROUTE_PREFIX}/v1/[signal]`);
  });

  it.each([
    ["the PostHog token is unset", "DESKTOP_OTLP_POSTHOG_TOKEN", "traces"],
    [
      "the deployment environment is unset",
      "DESKTOP_OTLP_DEPLOYMENT_ENVIRONMENT",
      "traces",
    ],
    ["the signal is unknown", undefined, "profiles"],
  ])("answers 404 and sends nothing when %s", async (_label, unset, signal) => {
    if (unset) {
      mocks.env[unset] = undefined;
    }

    const response = await POST(
      ...exportRequest(signal, { body: GENAI_TRACE_BODY })
    );

    expect(response.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [
      "a JSON content type",
      { contentType: "application/json" },
      KeylessTelemetryRejectionReason.InvalidContentType,
    ],
    [
      "no installation id",
      { installId: null },
      KeylessTelemetryRejectionReason.InvalidRequest,
    ],
    [
      "a non-UUID installation id",
      { installId: "not-a-uuid" },
      KeylessTelemetryRejectionReason.InvalidRequest,
    ],
  ])("refuses %s with 400 before forwarding", async (_label, options, code) => {
    const response = await POST(
      ...exportRequest(KeylessTelemetrySignal.Traces, {
        body: GENAI_TRACE_BODY,
        ...options,
      })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a body over the desktop transport's own ceiling with 413", async () => {
    const response = await POST(
      ...exportRequest(KeylessTelemetrySignal.Traces, {
        body: new Uint8Array(KEYLESS_TELEMETRY_MAX_BODY_BYTES + 1),
      })
    );

    expect(response.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers 500 and forwards nothing when the upload breaks off mid-read", async () => {
    const [request, context] = exportRequest(KeylessTelemetrySignal.Traces);
    const broken = new Request(request.url, {
      method: "POST",
      headers: request.headers,
      body: new ReadableStream({
        start(controller) {
          controller.error(new Error("client went away"));
        },
      }),
      duplex: "half",
    } as RequestInit);

    const response = await POST(broken, context);

    expect(response.status).toBe(500);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answers 500 and forwards nothing when the upload closes short of its Content-Length", async () => {
    const response = await POST(
      ...streamedExportRequest(
        GENAI_TRACE_BODY,
        GENAI_TRACE_BODY.byteLength + 1
      )
    );

    expect(response.status).toBe(500);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("forwards a streamed upload that meets its Content-Length", async () => {
    const response = await POST(
      ...streamedExportRequest(GENAI_TRACE_BODY, GENAI_TRACE_BODY.byteLength)
    );

    expect(response.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("accepts a body exactly at the ceiling", async () => {
    const response = await POST(
      ...exportRequest(KeylessTelemetrySignal.Logs, {
        body: new Uint8Array(KEYLESS_TELEMETRY_MAX_BODY_BYTES),
      })
    );

    expect(response.status).toBe(200);
  });

  it("refuses an install past its budget, and only that install", async () => {
    for (let i = 0; i < DESKTOP_OTLP_INSTALL_BUDGET_PER_WINDOW; i += 1) {
      expect(
        (await POST(...exportRequest(KeylessTelemetrySignal.Metrics))).status
      ).toBe(200);
    }

    const refused = await POST(
      ...exportRequest(KeylessTelemetrySignal.Metrics)
    );
    const other = await POST(
      ...exportRequest(KeylessTelemetrySignal.Metrics, {
        installId: OTHER_INSTALL_ID,
      })
    );

    expect(refused.status).toBe(429);
    expect(refused.headers.get("retry-after")).toBe("60");
    expect(await refused.json()).toMatchObject({
      code: KeylessTelemetryRejectionReason.RateLimited,
    });
    expect(other.status).toBe(200);
  });

  it.each([
    [
      "PostHog answers 500",
      () => fetchMock.mockResolvedValueOnce(new Response("", { status: 500 })),
    ],
    [
      "PostHog is unreachable",
      () => fetchMock.mockRejectedValueOnce(new TypeError("fetch failed")),
    ],
  ])(
    "answers a retryable 503 collector_unavailable when %s",
    async (_label, arrange) => {
      arrange();

      const response = await POST(
        ...exportRequest(KeylessTelemetrySignal.Traces, {
          body: GENAI_TRACE_BODY,
        })
      );

      expect(response.status).toBe(503);
      expect(response.headers.get("retry-after")).toBe(
        String(KEYLESS_TELEMETRY_RETRY_AFTER_SECONDS)
      );
      expect(await response.json()).toMatchObject({
        code: KeylessTelemetryRejectionReason.CollectorUnavailable,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(error).not.toHaveBeenCalledWith(
        DESKTOP_OTLP_POSTHOG_TOKEN_REFUSED_EVENT,
        expect.anything()
      );
    }
  );

  it.each([400, 413, 415])(
    "answers 400 otlp_rejected when PostHog refuses the payload with %i",
    async (status) => {
      fetchMock.mockResolvedValueOnce(new Response("", { status }));

      const response = await POST(
        ...exportRequest(KeylessTelemetrySignal.Traces, {
          body: GENAI_TRACE_BODY,
        })
      );

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        code: KeylessTelemetryRejectionReason.OtlpRejected,
      });
      expect(warn).toHaveBeenCalledWith(expect.any(String), { status });
    }
  );

  it.each([401, 403])(
    "answers a retryable 503 collector_unavailable and logs the refused token when PostHog answers %i",
    async (status) => {
      fetchMock.mockResolvedValueOnce(new Response("", { status }));

      const response = await POST(
        ...exportRequest(KeylessTelemetrySignal.Traces, {
          body: GENAI_TRACE_BODY,
        })
      );

      expect(response.status).toBe(503);
      expect(response.headers.get("retry-after")).toBe(
        String(KEYLESS_TELEMETRY_RETRY_AFTER_SECONDS)
      );
      expect(await response.json()).toMatchObject({
        code: KeylessTelemetryRejectionReason.CollectorUnavailable,
      });
      expect(error).toHaveBeenCalledWith(
        DESKTOP_OTLP_POSTHOG_TOKEN_REFUSED_EVENT,
        { status }
      );
    }
  );

  it("bounds the PostHog forward and answers 503 collector_unavailable when it runs out", async () => {
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValueOnce(
        AbortSignal.abort(new DOMException("timed out", "TimeoutError"))
      );
    fetchMock.mockImplementationOnce((_url, init) =>
      init.signal?.aborted
        ? Promise.reject(init.signal.reason)
        : Promise.resolve(new Response("", { status: 200 }))
    );

    const response = await POST(
      ...exportRequest(KeylessTelemetrySignal.Traces, {
        body: GENAI_TRACE_BODY,
      })
    );

    expect(timeout).toHaveBeenCalledWith(
      KEYLESS_TELEMETRY_COLLECTOR_TIMEOUT_MS
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      code: KeylessTelemetryRejectionReason.CollectorUnavailable,
    });
  });
});
