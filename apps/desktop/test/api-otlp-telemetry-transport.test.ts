import assert from "node:assert/strict";
import { DesktopClientAttributionHeader } from "@repo/api/src/types/desktop-client-attribution";
import {
  KEYLESS_TELEMETRY_API_ROUTE_PREFIX,
  KEYLESS_TELEMETRY_CONTENT_TYPE,
  KEYLESS_TELEMETRY_MAX_BODY_BYTES,
  KEYLESS_TELEMETRY_RETRY_AFTER_SECONDS,
  KeylessTelemetrySignal,
} from "@repo/shared-platform/keyless-telemetry";
import { afterEach, beforeEach, describe, it, vi } from "vitest";
import {
  createApiOtlpTelemetryTransport,
  type TelemetrySessionContext,
} from "../src/main/telemetry/api-otlp-telemetry-transport.js";

const API_ORIGIN = "https://api.example.test";
const CONTEXT: TelemetrySessionContext = {
  appInstallationId: "2f1c8f8e-3b7a-4c1d-9e2f-5a6b7c8d9e0f",
  serviceVersion: "1.2.3",
  deploymentEnvironmentName: "production",
};
const BODY = new Uint8Array([1, 2, 3]);

describe("api OTLP telemetry transport (ISS-12211)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("posts the body unchanged to the API route with the install id and no credential", async () => {
    const harness = createHarness([200]);
    harness.transport.start(CONTEXT);

    assert.equal(
      await harness.transport.export(KeylessTelemetrySignal.Traces, BODY),
      true
    );

    assert.equal(harness.requests.length, 1);
    const [request] = harness.requests;
    assert.equal(
      request.url,
      `${API_ORIGIN}${KEYLESS_TELEMETRY_API_ROUTE_PREFIX}/v1/traces`
    );
    assert.equal(request.init.method, "POST");
    assert.deepEqual(request.init.headers, {
      [DesktopClientAttributionHeader.InstallationId]:
        CONTEXT.appInstallationId,
      [DesktopClientAttributionHeader.ClientVersion]: CONTEXT.serviceVersion,
      "content-type": KEYLESS_TELEMETRY_CONTENT_TYPE,
    });
    assert.deepEqual(request.init.body, BODY);
    assert.equal(harness.transport.getDiagnostics().sent, 1);
  });

  it.each([
    [429, "droppedRateLimited"],
    [503, "droppedCollectorUnavailable"],
    [404, "droppedCollectorUnavailable"],
  ] as const)(
    "counts a %i, and the exports its cooldown refuses, as %s",
    async (status, counter) => {
      let now = 0;
      const harness = createHarness([status, 200], {
        now: () => now,
        retryAfter: "60",
      });
      harness.transport.start(CONTEXT);

      await harness.transport.export(KeylessTelemetrySignal.Logs, BODY);
      now = 59_999;
      await harness.transport.export(KeylessTelemetrySignal.Logs, BODY);
      now = 60_000;
      await harness.transport.export(KeylessTelemetrySignal.Logs, BODY);

      const diagnostics = harness.transport.getDiagnostics();
      assert.equal(
        harness.requests.length,
        2,
        "the cooled-down export never left"
      );
      assert.equal(diagnostics[counter], 2);
      assert.equal(
        diagnostics.droppedRateLimited +
          diagnostics.droppedCollectorUnavailable,
        2,
        "a cooldown refusal is counted against the answer that started it"
      );
      assert.equal(diagnostics.sent, 1);
    }
  );

  it("cools down for the default window when the request goes unanswered", async () => {
    let now = 0;
    vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(
      AbortSignal.abort(new DOMException("timed out", "TimeoutError"))
    );
    const harness = createHarness(["timeout"], { now: () => now });
    harness.transport.start(CONTEXT);

    await harness.transport.export(KeylessTelemetrySignal.Traces, BODY);
    now = KEYLESS_TELEMETRY_RETRY_AFTER_SECONDS * 1000 - 1;
    await harness.transport.export(KeylessTelemetrySignal.Traces, BODY);

    const diagnostics = harness.transport.getDiagnostics();
    assert.equal(diagnostics.droppedCollectorUnavailable, 2);
    assert.equal(diagnostics.droppedRateLimited, 0);
    assert.equal(diagnostics.droppedNoSession, 0);
    assert.equal(harness.requests.length, 1);
  });

  it("counts an unreachable API as no session, with no cooldown", async () => {
    const harness = createHarness(["network", 200]);
    harness.transport.start(CONTEXT);

    await harness.transport.export(KeylessTelemetrySignal.Traces, BODY);
    await harness.transport.export(KeylessTelemetrySignal.Traces, BODY);

    const diagnostics = harness.transport.getDiagnostics();
    assert.equal(diagnostics.droppedNoSession, 1);
    assert.equal(diagnostics.droppedCollectorUnavailable, 0);
    assert.equal(diagnostics.droppedRateLimited, 0);
    assert.equal(diagnostics.sent, 1);
    assert.equal(harness.requests.length, 2);
  });

  it("counts an origin the policy refuses as no session, without a request", async () => {
    const harness = createHarness([200], { apiOrigin: "not a url" });
    harness.transport.start(CONTEXT);

    assert.equal(
      await harness.transport.export(KeylessTelemetrySignal.Traces, BODY),
      false
    );

    assert.equal(harness.transport.getDiagnostics().droppedNoSession, 1);
    assert.equal(harness.requests.length, 0);
  });

  it("keeps the later cooldown when in-flight exports answer out of order", async () => {
    let now = 0;
    const answers: ((response: Response) => void)[] = [];
    const transport = createApiOtlpTelemetryTransport({
      getApiOrigin: () => API_ORIGIN,
      fetchFn: (() =>
        new Promise<Response>((resolve) => {
          answers.push(resolve);
        })) as typeof fetch,
      now: () => now,
      shutdownDrainMs: 0,
    });
    transport.start(CONTEXT);

    const older = transport.export(KeylessTelemetrySignal.Traces, BODY);
    const newer = transport.export(KeylessTelemetrySignal.Logs, BODY);
    assert.equal(answers.length, 2);
    answers[1](
      new Response(null, { status: 429, headers: { "retry-after": "60" } })
    );
    await newer;
    answers[0](
      new Response(null, { status: 503, headers: { "retry-after": "30" } })
    );
    await older;

    now = 59_999;
    const cooled = transport.export(KeylessTelemetrySignal.Traces, BODY);
    assert.equal(answers.length, 2, "the 429's 60 s window still holds");
    assert.equal(await cooled, false);
    assert.equal(
      transport.getDiagnostics().droppedRateLimited,
      2,
      "the refusal is counted against the 429 that set the later deadline"
    );
    now = 60_000;
    const resumed = transport.export(KeylessTelemetrySignal.Traces, BODY);
    assert.equal(answers.length, 3);
    answers[2](new Response(null, { status: 200 }));
    assert.equal(await resumed, true);
  });

  it.each([400, 403, 413])(
    "counts a %i as invalid, with no cooldown",
    async (status) => {
      const harness = createHarness([status, 200]);
      harness.transport.start(CONTEXT);

      await harness.transport.export(KeylessTelemetrySignal.Traces, BODY);
      await harness.transport.export(KeylessTelemetrySignal.Traces, BODY);

      const diagnostics = harness.transport.getDiagnostics();
      assert.equal(diagnostics.droppedInvalid, 1);
      assert.equal(diagnostics.sent, 1);
    }
  );

  it("drops a body over the ceiling without sending it", async () => {
    const harness = createHarness([200]);
    harness.transport.start(CONTEXT);

    assert.equal(
      await harness.transport.export(
        KeylessTelemetrySignal.Traces,
        new Uint8Array(KEYLESS_TELEMETRY_MAX_BODY_BYTES + 1)
      ),
      false
    );

    assert.equal(harness.transport.getDiagnostics().droppedOversize, 1);
    assert.equal(harness.requests.length, 0);
  });

  it("sends nothing before start or after stop", async () => {
    const harness = createHarness([200]);

    assert.equal(
      await harness.transport.export(KeylessTelemetrySignal.Traces, BODY),
      false
    );
    harness.transport.start(CONTEXT);
    await harness.transport.export(KeylessTelemetrySignal.Traces, BODY);
    await harness.transport.stop();

    assert.equal(
      await harness.transport.export(KeylessTelemetrySignal.Traces, BODY),
      false
    );
    assert.equal(harness.requests.length, 1);
  });
});

describe("api OTLP telemetry transport bounded drain (ISS-6328)", () => {
  const SHUTDOWN_DRAIN_MS = 1500;

  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("flush() waits for an in-flight export and leaves the transport usable", async () => {
    const { transport, answers } = createHeldHarness(SHUTDOWN_DRAIN_MS);
    transport.start(CONTEXT);
    const crashExport = transport.export(KeylessTelemetrySignal.Logs, BODY);

    const sentWhenFlushed = transport
      .flush()
      .then(() => transport.getDiagnostics().sent);
    answers[0](new Response(null, { status: 200 }));

    assert.equal(await sentWhenFlushed, 1);
    assert.equal(await crashExport, true);
    const later = transport.export(KeylessTelemetrySignal.Logs, BODY);
    assert.equal(answers.length, 2, "the export after flush() left");
    answers[1](new Response(null, { status: 200 }));
    assert.equal(await later, true);
  });

  it("stop() waits for an in-flight export before it resolves", async () => {
    const { transport, answers } = createHeldHarness(SHUTDOWN_DRAIN_MS);
    transport.start(CONTEXT);
    const shutdownExport = transport.export(KeylessTelemetrySignal.Logs, BODY);

    let stopped = false;
    const stopping = Promise.resolve(transport.stop()).then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(SHUTDOWN_DRAIN_MS - 1);
    assert.equal(stopped, false, "stop() resolved with the export in flight");
    answers[0](new Response(null, { status: 200 }));
    await stopping;

    assert.equal(await shutdownExport, true);
    assert.equal(transport.getDiagnostics().sent, 1);
  });

  it("flush() gives up on a never-answered export at the drain cap", async () => {
    const { transport, answers } = createHeldHarness(SHUTDOWN_DRAIN_MS);
    transport.start(CONTEXT);
    const unanswered = transport.export(KeylessTelemetrySignal.Logs, BODY);
    assert.equal(answers.length, 1);

    let flushed = false;
    const flushing = transport.flush().then(() => {
      flushed = true;
    });
    await vi.advanceTimersByTimeAsync(SHUTDOWN_DRAIN_MS - 1);
    assert.equal(flushed, false);
    await vi.advanceTimersByTimeAsync(1);
    await flushing;
    assert.equal(flushed, true);
    answers[0](new Response(null, { status: 200 }));
    assert.equal(await unanswered, true, "flush() left the export running");
  });
});

type ScriptedResponse = number | "network" | "timeout";

function createHarness(
  script: ScriptedResponse[],
  options: { now?: () => number; retryAfter?: string; apiOrigin?: string } = {}
) {
  const requests: { url: string; init: RequestInit }[] = [];
  const fetchFn = (url: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(url), init: init ?? {} });
    const next = script.shift() ?? 200;
    if (next === "network") {
      return Promise.reject(new TypeError("fetch failed"));
    }
    if (next === "timeout") {
      return Promise.reject(init?.signal?.reason);
    }
    return Promise.resolve(
      new Response(null, {
        status: next,
        headers: options.retryAfter
          ? { "retry-after": options.retryAfter }
          : {},
      })
    );
  };
  const transport = createApiOtlpTelemetryTransport({
    getApiOrigin: () => options.apiOrigin ?? API_ORIGIN,
    fetchFn: fetchFn as typeof fetch,
    now: options.now,
    shutdownDrainMs: 0,
  });
  return { transport, requests };
}

function createHeldHarness(shutdownDrainMs: number) {
  const answers: ((response: Response) => void)[] = [];
  const transport = createApiOtlpTelemetryTransport({
    getApiOrigin: () => API_ORIGIN,
    fetchFn: (() =>
      new Promise<Response>((resolve) => {
        answers.push(resolve);
      })) as typeof fetch,
    shutdownDrainMs,
  });
  return { transport, answers };
}
