import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockDnsLookup } = vi.hoisted(() => ({ mockDnsLookup: vi.fn() }));

vi.mock("node:dns", () => ({ lookup: mockDnsLookup }));

vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { log } from "@repo/observability/log";
import { PenseroCredentialSource } from "../credential";
import { fetchDeliverySegment } from "../delivery-client";
import { EgressBlockedError, EgressBlockReason } from "../pinned-egress";

const TEST_TOKEN = "tk_public:sk_secret";
const TENANT_BASE = "https://pensero.tenant-supplied.example/api";
const OPERATOR_BASE = "https://pensero.internal.corp/api";
const IPV4 = 4;
const UNROUTABLE_PUBLIC_ADDRESS = "192.0.2.1";
const EGRESS_LOG_TAG = "[pensero/egress]";

const WINDOW = {
  startDate: "2026-08-01",
  endDate: "2026-08-04",
  teamIdentifiers: ["Engineering"] as const,
};

function answerWith(address: string): void {
  mockDnsLookup.mockImplementation(
    (
      _hostname: string,
      _options: unknown,
      callback: (
        error: Error | null,
        addresses: { address: string; family: number }[]
      ) => void
    ) => {
      callback(null, [{ address, family: IPV4 }]);
    }
  );
}

function loggedAnEgressRefusal(): boolean {
  return vi
    .mocked(log.error)
    .mock.calls.some((call) => String(call[0]).includes(EGRESS_LOG_TAG));
}

describe("fetchDeliverySegment transport selection", () => {
  let globalFetch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    globalFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          start_date: WINDOW.startDate,
          end_date: WINDOW.endDate,
          users: [],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      )
    );
    vi.stubGlobal("fetch", globalFetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    mockDnsLookup.mockReset();
  });

  it("refuses an ORG-supplied base whose DNS answer is internal, before any request", async () => {
    answerWith("127.0.0.1");

    const thrown = await fetchDeliverySegment({
      ...WINDOW,
      credential: {
        token: TEST_TOKEN,
        baseUrl: TENANT_BASE,
        baseUrlSource: PenseroCredentialSource.Organization,
      },
    }).catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(EgressBlockedError);
    expect((thrown as EgressBlockedError).reason).toBe(
      EgressBlockReason.InternalAddress
    );
    expect(globalFetch).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(log.error).mock.calls)).not.toContain(
      "sk_secret"
    );
  });

  it("hands an ORG-supplied base to the pinned lookup without dialling", async () => {
    const controller = new AbortController();
    let lookupHost: string | undefined;
    let lookupOptions: unknown;
    mockDnsLookup.mockImplementation((hostname: string, options: unknown) => {
      lookupHost = hostname;
      lookupOptions = options;
      controller.abort();
    });

    const thrown = await fetchDeliverySegment({
      ...WINDOW,
      credential: {
        token: TEST_TOKEN,
        baseUrl: TENANT_BASE,
        baseUrlSource: PenseroCredentialSource.Organization,
      },
      signal: controller.signal,
    }).catch((error: unknown) => error);

    expect(lookupHost).toBe("pensero.tenant-supplied.example");
    expect(lookupOptions).toMatchObject({ all: true });
    expect(thrown).not.toBeInstanceOf(EgressBlockedError);
    expect(loggedAnEgressRefusal()).toBe(false);
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it.each([
    [PenseroCredentialSource.Environment],
    [PenseroCredentialSource.Default],
  ])("does not pin an operator-supplied base (%s)", async (baseUrlSource) => {
    answerWith("127.0.0.1");

    await fetchDeliverySegment({
      ...WINDOW,
      credential: {
        token: TEST_TOKEN,
        baseUrl: OPERATOR_BASE,
        baseUrlSource,
      },
    });

    expect(globalFetch).toHaveBeenCalledTimes(1);
    expect(mockDnsLookup).not.toHaveBeenCalled();
  });

  it("refuses an ORG-supplied IPv6-literal base pointing at an internal address", async () => {
    answerWith(UNROUTABLE_PUBLIC_ADDRESS);

    const thrown = await fetchDeliverySegment({
      ...WINDOW,
      credential: {
        token: TEST_TOKEN,
        baseUrl: "https://[fd00::1]/api",
        baseUrlSource: PenseroCredentialSource.Organization,
      },
    }).catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(EgressBlockedError);
    expect((thrown as EgressBlockedError).reason).toBe(
      EgressBlockReason.InternalAddress
    );
    expect(globalFetch).not.toHaveBeenCalled();
    expect(mockDnsLookup).not.toHaveBeenCalled();
  });

  it("does not send an ORG-supplied public IPv6-literal base to the resolver", async () => {
    answerWith(UNROUTABLE_PUBLIC_ADDRESS);

    const thrown = await fetchDeliverySegment({
      ...WINDOW,
      credential: {
        token: TEST_TOKEN,
        baseUrl: "https://[2606:4700::1111]/api",
        baseUrlSource: PenseroCredentialSource.Organization,
      },
      signal: AbortSignal.abort(),
    }).catch((error: unknown) => error);

    expect(thrown).not.toBeInstanceOf(EgressBlockedError);
    expect(loggedAnEgressRefusal()).toBe(false);
    expect(mockDnsLookup).not.toHaveBeenCalled();
  });

  it("pins a credential that carries no source label", async () => {
    answerWith("169.254.169.254");

    await expect(
      fetchDeliverySegment({
        ...WINDOW,
        credential: { token: TEST_TOKEN, baseUrl: TENANT_BASE },
      })
    ).rejects.toBeInstanceOf(EgressBlockedError);
    expect(globalFetch).not.toHaveBeenCalled();
  });
});
