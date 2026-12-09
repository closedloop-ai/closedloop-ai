import { randomUUID } from "node:crypto";
import { DesktopClientAttributionHeader } from "@repo/api/src/types/desktop-client-attribution";
import { log } from "@repo/observability/log";
import {
  KEYLESS_TELEMETRY_COLLECTOR_TIMEOUT_MS,
  KEYLESS_TELEMETRY_CONTENT_TYPE,
  KeylessTelemetryRejectionReason,
  KeylessTelemetrySignal,
} from "@repo/shared-platform/keyless-telemetry";
import { POSTHOG_AI_OTLP_TRACES_URL } from "@repo/shared-platform/otlp/posthog-product-signals";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  decodeForwarded,
  exportRequest,
  genAiSpan,
  INSTALL_ID,
  OPAQUE_BODY,
  traceExport,
} from "@/__tests__/support/desktop/otlp/route.test-fixtures";
import { DesktopOtlpDeploymentEnvironment } from "@/lib/desktop-otlp-deployment-environment";

const mocks = vi.hoisted(() => ({
  env: {} as Record<string, string | undefined>,
  getVercelOidcToken: vi.fn(),
}));

vi.mock("@/env", () => ({ env: mocks.env }));
vi.mock("@vercel/oidc", () => ({
  getVercelOidcToken: mocks.getVercelOidcToken,
}));

import {
  DESKTOP_OTLP_COLLECTOR_FORWARD_FAILED_EVENT,
  DESKTOP_OTLP_INSTALL_ID_REFUSED_EVENT,
  desktopOtlpInstallBudget,
  desktopOtlpInstallIdAdmission,
} from "./handler";
import {
  INSTALL_ID_ADMISSION_MAX_NEW_IDS,
  INSTALL_ID_ADMISSION_WINDOW_MS,
} from "./install-id-admission";
import { POST } from "./route";

const COLLECTOR_URL = "https://relay.closedloop.ai";
const ADDRESS = "198.51.100.7";
const OTHER_ADDRESS = "198.51.100.8";
const COLLECTOR_AUDIENCE = "https://relay.closedloop.ai/otlp";
const OIDC_TOKEN = "vercel-oidc-token";
const GENAI_TRACE_BODY = traceExport([
  genAiSpan("0101010101010101", "chat claude-sonnet"),
]);

const fetchMock = vi.fn((_url: string | URL, _init: RequestInit) =>
  Promise.resolve(new Response("", { status: 200 }))
);

describe("POST /desktop/otlp/v1/[signal] forwards to the relay-host Collector (ISS-14431)", () => {
  let warn: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    mocks.env.DESKTOP_OTLP_POSTHOG_TOKEN = "phc_test_project_token";
    mocks.env.DESKTOP_OTLP_DEPLOYMENT_ENVIRONMENT =
      DesktopOtlpDeploymentEnvironment.Stage;
    mocks.env.DESKTOP_OTLP_COLLECTOR_URL = COLLECTOR_URL;
    mocks.env.DESKTOP_OTLP_COLLECTOR_OIDC_AUDIENCE = COLLECTOR_AUDIENCE;
    mocks.getVercelOidcToken.mockResolvedValue(OIDC_TOKEN);
    fetchMock.mockClear();
    fetchMock.mockImplementation(() =>
      Promise.resolve(new Response("", { status: 200 }))
    );
    vi.stubGlobal("fetch", fetchMock);
    desktopOtlpInstallBudget.clear();
    desktopOtlpInstallIdAdmission.clear();
    vi.spyOn(log, "info").mockImplementation(() => undefined);
    warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each([
    KeylessTelemetrySignal.Traces,
    KeylessTelemetrySignal.Metrics,
    KeylessTelemetrySignal.Logs,
  ])(
    "sends a %s batch byte for byte with the install id and an OIDC bearer",
    async (signal) => {
      const body =
        signal === KeylessTelemetrySignal.Traces
          ? GENAI_TRACE_BODY
          : OPAQUE_BODY;

      const response = await POST(...exportRequest(signal, { body }));

      expect(response.status).toBe(200);
      expect(mocks.getVercelOidcToken).toHaveBeenCalledWith({
        audience: COLLECTOR_AUDIENCE,
      });
      const calls = collectorCalls();
      expect(calls).toHaveLength(1);
      const [url, init] = calls[0];
      expect(url).toBe(`${COLLECTOR_URL}/v1/${signal}`);
      expect(init.method).toBe("POST");
      expect(init.headers).toEqual({
        authorization: `Bearer ${OIDC_TOKEN}`,
        "content-type": KEYLESS_TELEMETRY_CONTENT_TYPE,
        [DesktopClientAttributionHeader.InstallationId]: INSTALL_ID,
      });
      expect(init.body).toEqual(body);
    }
  );

  it("keeps the PostHog leg as it was: the GenAI spans still go to PostHog, beside the Collector", async () => {
    const response = await POST(
      ...exportRequest(KeylessTelemetrySignal.Traces, {
        body: GENAI_TRACE_BODY,
      })
    );

    expect(response.status).toBe(200);
    const sentToPosthog = posthogCalls();
    expect(sentToPosthog).toHaveLength(1);
    expect(decodeForwarded(sentToPosthog[0]).spans).toHaveLength(1);
    expect(collectorCalls()).toHaveLength(1);
  });

  it.each([
    [
      "answers 500",
      () => Promise.resolve(new Response("", { status: 500 })),
      { status: 500 },
    ],
    [
      "refuses the payload with 400",
      () => Promise.resolve(new Response("", { status: 400 })),
      { status: 400 },
    ],
    [
      "is unreachable",
      () => Promise.reject(new TypeError("fetch failed")),
      { error: "fetch failed" },
    ],
  ])(
    "answers a metrics batch 200 accepted when the Collector %s, and logs it",
    async (_label, arrange, detail) => {
      answerCollectorWith(arrange);

      const response = await POST(
        ...exportRequest(KeylessTelemetrySignal.Metrics)
      );

      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        data: { accepted: true },
      });
      expect(collectorCalls()).toHaveLength(1);
      expect(warn).toHaveBeenCalledWith(
        DESKTOP_OTLP_COLLECTOR_FORWARD_FAILED_EVENT,
        { signal: KeylessTelemetrySignal.Metrics, ...detail }
      );
    }
  );

  it("answers a traces batch with the PostHog leg's answer when the Collector fails", async () => {
    answerCollectorWith(() =>
      Promise.resolve(new Response("", { status: 503 }))
    );

    const response = await POST(
      ...exportRequest(KeylessTelemetrySignal.Traces, {
        body: GENAI_TRACE_BODY,
      })
    );

    expect(response.status).toBe(200);
    expect(posthogCalls()).toHaveLength(1);
  });

  it("answers 200 when the OIDC token cannot be minted, and sends the Collector nothing", async () => {
    mocks.getVercelOidcToken.mockRejectedValue(new Error("no OIDC token"));

    const response = await POST(...exportRequest(KeylessTelemetrySignal.Logs));

    expect(response.status).toBe(200);
    expect(collectorCalls()).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith(
      DESKTOP_OTLP_COLLECTOR_FORWARD_FAILED_EVENT,
      { signal: KeylessTelemetrySignal.Logs, error: "no OIDC token" }
    );
  });

  it("still forwards a traces body this route cannot decode, and answers it as before", async () => {
    const response = await POST(
      ...exportRequest(KeylessTelemetrySignal.Traces, { body: OPAQUE_BODY })
    );

    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({
      code: KeylessTelemetryRejectionReason.OtlpRejected,
    });
    expect(posthogCalls()).toHaveLength(0);
    expect(collectorCalls()).toHaveLength(1);
  });

  it("passes the route's deadline to the Collector fetch and answers 200 when it runs out", async () => {
    const timeout = vi
      .spyOn(AbortSignal, "timeout")
      .mockReturnValueOnce(
        AbortSignal.abort(new DOMException("timed out", "TimeoutError"))
      );
    fetchMock.mockImplementation((_url, init) =>
      init.signal?.aborted
        ? Promise.reject(init.signal.reason)
        : Promise.resolve(new Response("", { status: 200 }))
    );

    const response = await POST(
      ...exportRequest(KeylessTelemetrySignal.Metrics)
    );

    expect(timeout).toHaveBeenCalledWith(
      KEYLESS_TELEMETRY_COLLECTOR_TIMEOUT_MS
    );
    expect(response.status).toBe(200);
    expect(warn).toHaveBeenCalledWith(
      DESKTOP_OTLP_COLLECTOR_FORWARD_FAILED_EVENT,
      { signal: KeylessTelemetrySignal.Metrics, error: "timed out" }
    );
  });

  it("bounds a hung OIDC token exchange by the same deadline and answers 200", async () => {
    const deadline = new AbortController();
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(deadline.signal);
    // Aborted once both arms of the route's race are listening, as a real
    // timeout would be: a signal already aborted when a listener attaches
    // never fires it.
    mocks.getVercelOidcToken.mockImplementation(() => {
      queueMicrotask(() =>
        deadline.abort(new DOMException("timed out", "TimeoutError"))
      );
      return new Promise(() => undefined);
    });

    const response = await POST(
      ...exportRequest(KeylessTelemetrySignal.Metrics)
    );

    expect(response.status).toBe(200);
    expect(collectorCalls()).toHaveLength(0);
    expect(warn).toHaveBeenCalledWith(
      DESKTOP_OTLP_COLLECTOR_FORWARD_FAILED_EVENT,
      { signal: KeylessTelemetrySignal.Metrics, error: "timed out" }
    );
  });

  it.each([
    "DESKTOP_OTLP_COLLECTOR_URL",
    "DESKTOP_OTLP_COLLECTOR_OIDC_AUDIENCE",
  ])("sends the Collector nothing when %s is unset", async (unset) => {
    mocks.env[unset] = undefined;

    const response = await POST(
      ...exportRequest(KeylessTelemetrySignal.Metrics)
    );

    expect(response.status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.getVercelOidcToken).not.toHaveBeenCalled();
  });

  it.each([
    ["a v7 UUID", "01890a5d-ac96-774b-bcce-b302099a8057"],
    ["the nil UUID", "00000000-0000-0000-0000-000000000000"],
  ])(
    "answers a batch whose install id is %s as before but sends the Collector nothing",
    async (_label, installId) => {
      const metrics = await POST(
        ...exportRequest(KeylessTelemetrySignal.Metrics, { installId })
      );
      const traces = await POST(
        ...exportRequest(KeylessTelemetrySignal.Traces, {
          body: GENAI_TRACE_BODY,
          installId,
        })
      );

      expect(metrics.status).toBe(200);
      expect(traces.status).toBe(200);
      expect(posthogCalls()).toHaveLength(1);
      expect(collectorCalls()).toHaveLength(0);
      expect(mocks.getVercelOidcToken).not.toHaveBeenCalled();
    }
  );

  it.each([
    ["malformed", "not-a-uuid"],
    ["too long", `${INSTALL_ID}0`],
    ["empty", ""],
  ])(
    "refuses a %s install id with 400, as before, and sends nothing",
    async (_label, installId) => {
      const response = await POST(
        ...exportRequest(KeylessTelemetrySignal.Metrics, { installId })
      );

      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({
        code: KeylessTelemetryRejectionReason.InvalidRequest,
      });
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );

  it("forwards at most its cap of new install ids per client address, answering the rest as before", async () => {
    const admitted = Array.from(
      { length: INSTALL_ID_ADMISSION_MAX_NEW_IDS },
      () => randomUUID()
    );
    const overCap = randomUUID();
    const send = (installId: string, address: string) => {
      const [request, context] = exportRequest(KeylessTelemetrySignal.Metrics, {
        installId,
      });
      request.headers.set("x-forwarded-for", address);
      return POST(request, context);
    };
    const forwardedIds = () =>
      collectorCalls().map(
        ([, init]) =>
          new Headers(init.headers).get(
            DesktopClientAttributionHeader.InstallationId
          ) ?? ""
      );

    for (const installId of admitted) {
      expect((await send(installId, ADDRESS)).status).toBe(200);
    }
    const refused = await send(overCap, ADDRESS);
    const alreadyAdmitted = await send(admitted[0], ADDRESS);
    const otherAddress = await send(overCap, OTHER_ADDRESS);

    expect(refused.status).toBe(200);
    expect(await refused.json()).toMatchObject({ data: { accepted: true } });
    expect(alreadyAdmitted.status).toBe(200);
    expect(otherAddress.status).toBe(200);
    expect(forwardedIds()).toEqual([...admitted, admitted[0], overCap]);
  });

  it("warns once when an address first passes its cap, not on each refused request", async () => {
    for (let n = 0; n < INSTALL_ID_ADMISSION_MAX_NEW_IDS; n++) {
      await POST(
        ...exportRequest(KeylessTelemetrySignal.Metrics, {
          installId: randomUUID(),
        })
      );
    }
    expect(refusalWarnings()).toHaveLength(0);

    await POST(
      ...exportRequest(KeylessTelemetrySignal.Metrics, {
        installId: randomUUID(),
      })
    );
    await POST(
      ...exportRequest(KeylessTelemetrySignal.Metrics, {
        installId: randomUUID(),
      })
    );

    expect(refusalWarnings()).toEqual([
      [
        DESKTOP_OTLP_INSTALL_ID_REFUSED_EVENT,
        {
          maxNewIds: INSTALL_ID_ADMISSION_MAX_NEW_IDS,
          windowMs: INSTALL_ID_ADMISSION_WINDOW_MS,
        },
      ],
    ]);
  });

  it("sends the Collector nothing for a request it refuses before reading", async () => {
    const response = await POST(
      ...exportRequest(KeylessTelemetrySignal.Metrics, { installId: null })
    );

    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

function collectorCalls(): [string, RequestInit][] {
  return fetchMock.mock.calls
    .filter(([url]) => String(url).startsWith(COLLECTOR_URL))
    .map(([url, init]) => [String(url), init]);
}

function refusalWarnings() {
  return vi
    .mocked(log.warn)
    .mock.calls.filter(
      ([event]) => event === DESKTOP_OTLP_INSTALL_ID_REFUSED_EVENT
    );
}

function posthogCalls(): RequestInit[] {
  return fetchMock.mock.calls
    .filter(([url]) => String(url) === POSTHOG_AI_OTLP_TRACES_URL)
    .map(([, init]) => init);
}

function answerCollectorWith(arrange: () => Promise<Response>): void {
  fetchMock.mockImplementation((url) =>
    String(url).startsWith(COLLECTOR_URL)
      ? arrange()
      : Promise.resolve(new Response("", { status: 200 }))
  );
}
