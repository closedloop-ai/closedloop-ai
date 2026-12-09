import type { IncomingMessage } from "node:http";
import { PassThrough } from "node:stream";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockDnsLookup } = vi.hoisted(() => ({ mockDnsLookup: vi.fn() }));

vi.mock("node:dns", () => ({ lookup: mockDnsLookup }));

vi.mock("@repo/observability/log", () => ({
  log: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import { log } from "@repo/observability/log";
import {
  EGRESS_LOG_TAG,
  EgressBlockedError,
  EgressBlockReason,
  PenseroEgressTransportError,
  pinnedFetch,
  pinnedLookup,
  responseFromIncomingMessage,
} from "../pinned-egress";

const TENANT_HOST = "pensero.tenant-supplied.example";

const UNROUTABLE_PUBLIC_ADDRESS = "192.0.2.1";

const IPV4 = 4;
const IPV6 = 6;

const BLOCKED_ANSWERS: readonly (readonly [string, string, number])[] = [
  ["loopback", "127.0.0.1", IPV4],
  ["elsewhere in 127/8", "127.9.9.9", IPV4],
  ["the unspecified address", "0.0.0.0", IPV4],
  ["RFC 1918 10/8", "10.0.1.5", IPV4],
  ["RFC 1918 172.16/12", "172.20.3.4", IPV4],
  ["RFC 1918 192.168/16", "192.168.1.1", IPV4],
  ["RFC 6598 CGNAT 100.64/10", "100.100.0.1", IPV4],
  ["the cloud metadata endpoint", "169.254.169.254", IPV4],
  ["IPv6 loopback", "::1", IPV6],
  ["the IPv6 unspecified address", "::", IPV6],
  ["an IPv6 unique-local address", "fd00::1", IPV6],
  ["an IPv6 link-local address", "fe80::1", IPV6],
  ["an IPv4-mapped private address", "::ffff:10.0.1.5", IPV6],
  ["an IPv4-mapped loopback address", "::ffff:127.0.0.1", IPV6],
  ["a NAT64-embedded RFC 1918 address", "64:ff9b::a00:1", IPV6],
  ["a NAT64-embedded metadata endpoint", "64:ff9b::169.254.169.254", IPV6],
  ["a 6to4-embedded RFC 1918 address", "2002:a00:1::", IPV6],
  ["a 6to4-embedded loopback address", "2002:7f00:1::1", IPV6],
  ["an IPv4-compatible private address", "::10.0.1.5", IPV6],
  ["an IPv4-translated private address", "::ffff:0:10.0.1.5", IPV6],
  ["an IPv4-translated metadata endpoint", "::ffff:0:169.254.169.254", IPV6],
  ["a zone-scoped link-local address", "fe80::1%eth0", IPV6],
  ["an IPv6 site-local address", "fec0::1", IPV6],
  ["the top of the IPv6 site-local range", "feff::1", IPV6],
];

const ALLOWED_ANSWERS: readonly (readonly [string, string, number])[] = [
  ["a public IPv4 address", "93.184.216.34", IPV4],
  ["just below 10/8", "9.255.255.255", IPV4],
  ["just above 10/8", "11.0.0.1", IPV4],
  ["just below 172.16/12", "172.15.0.1", IPV4],
  ["just above 172.16/12", "172.32.0.1", IPV4],
  ["just below 100.64/10", "100.63.0.1", IPV4],
  ["just above 100.64/10", "100.128.0.1", IPV4],
  ["a public 169.253 address", "169.253.0.1", IPV4],
  ["a public IPv6 address", "2606:4700::1111", IPV6],
  ["an IPv4-mapped PUBLIC address", "::ffff:8.8.8.8", IPV6],
  ["a NAT64-embedded PUBLIC address", "64:ff9b::8.8.8.8", IPV6],
  ["a 6to4-embedded PUBLIC address", "2002:5db8:d822::1", IPV6],
  ["an IPv4-translated PUBLIC address", "::ffff:0:8.8.8.8", IPV6],
  ["a unique-local-adjacent public address", "fe00::1", IPV6],
];

type LookupOutcome = {
  error: Error | null;
  address: string | { address: string; family: number }[];
  family: number | undefined;
};

function answerWith(addresses: readonly (readonly [string, number])[]): void {
  mockDnsLookup.mockImplementation(
    (
      _hostname: string,
      _options: unknown,
      callback: (
        error: Error | null,
        addresses: { address: string; family: number }[]
      ) => void
    ) => {
      callback(
        null,
        addresses.map(([address, family]) => ({ address, family }))
      );
    }
  );
}

function loggedAnEgressRefusal(): boolean {
  return vi
    .mocked(log.error)
    .mock.calls.some((call) => String(call[0]).includes(EGRESS_LOG_TAG));
}

function runLookup(all: boolean): Promise<LookupOutcome> {
  return new Promise<LookupOutcome>((resolve) => {
    pinnedLookup(TENANT_HOST, { all, family: 0 }, (error, address, family) => {
      resolve({ error, address, family });
    });
  });
}

const OVERSIZED_BODY_BYTES = 32 * 1024 * 1024 + 1;

function incomingMessage(input: {
  statusCode: number;
  statusMessage?: string;
  headers?: Record<string, string | string[]>;
  body?: string;
  open?: boolean;
}): PassThrough & IncomingMessage {
  const stream = Object.assign(new PassThrough(), {
    statusCode: input.statusCode,
    statusMessage: input.statusMessage ?? "",
    headers: input.headers ?? {},
  });
  if (input.body !== undefined) {
    stream.write(input.body);
  }
  if (!input.open) {
    stream.end();
  }
  return stream as unknown as PassThrough & IncomingMessage;
}

describe("pinnedLookup", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    mockDnsLookup.mockReset();
  });

  it.each(BLOCKED_ANSWERS)(
    "refuses a public name resolving to %s",
    async (_label, address, family) => {
      answerWith([[address, family]]);
      const outcome = await runLookup(true);

      expect(outcome.error).toBeInstanceOf(EgressBlockedError);
      expect((outcome.error as EgressBlockedError).reason).toBe(
        EgressBlockReason.InternalAddress
      );
      expect(outcome.address).toEqual([]);
    }
  );

  it.each(ALLOWED_ANSWERS)(
    "still dials a legitimate external host at %s",
    async (_label, address, family) => {
      answerWith([[address, family]]);
      const outcome = await runLookup(true);

      expect(outcome.error).toBeNull();
      expect(outcome.address).toEqual([{ address, family }]);
    }
  );

  it.each([
    ["internal answer LAST", ["93.184.216.34", "10.0.1.5"]],
    ["internal answer FIRST", ["10.0.1.5", "93.184.216.34"]],
    ["internal answer in the MIDDLE", ["8.8.8.8", "127.0.0.1", "1.1.1.1"]],
  ])("refuses the whole host when the %s is internal", async (_label, set) => {
    answerWith(set.map((address) => [address, IPV4] as const));
    const outcome = await runLookup(true);

    expect(outcome.error).toBeInstanceOf(EgressBlockedError);
    expect(outcome.address).toEqual([]);
  });

  it("fails closed when the name does not resolve", async () => {
    mockDnsLookup.mockImplementation(
      (
        _hostname: string,
        _options: unknown,
        callback: (error: Error | null, addresses: unknown[]) => void
      ) => {
        callback(new Error("getaddrinfo ENOTFOUND"), []);
      }
    );
    const outcome = await runLookup(true);

    expect(outcome.error).toBeInstanceOf(EgressBlockedError);
    expect((outcome.error as EgressBlockedError).reason).toBe(
      EgressBlockReason.Unresolvable
    );
  });

  it("fails closed when the name resolves to nothing", async () => {
    answerWith([]);
    const outcome = await runLookup(true);

    expect(outcome.error).toBeInstanceOf(EgressBlockedError);
    expect((outcome.error as EgressBlockedError).reason).toBe(
      EgressBlockReason.NoAddresses
    );
  });

  it("answers a single-address lookup with one validated address", async () => {
    answerWith([["93.184.216.34", IPV4]]);
    const outcome = await runLookup(false);

    expect(outcome.error).toBeNull();
    expect(outcome.address).toBe("93.184.216.34");
    expect(outcome.family).toBe(IPV4);
    expect(mockDnsLookup).toHaveBeenCalledWith(
      TENANT_HOST,
      expect.objectContaining({ all: true }),
      expect.any(Function)
    );
  });

  it("refuses a single-address lookup whose set contains an internal answer", async () => {
    answerWith([
      ["93.184.216.34", IPV4],
      ["169.254.169.254", IPV4],
    ]);
    const outcome = await runLookup(false);

    expect(outcome.error).toBeInstanceOf(EgressBlockedError);
  });

  it("keeps the host and the resolved address out of the reason, and the address out of the log", async () => {
    answerWith([["10.0.1.5", IPV4]]);
    const outcome = await runLookup(true);

    const message = (outcome.error as Error).message;
    expect(message).toContain(EgressBlockReason.InternalAddress);
    expect(message).not.toContain(TENANT_HOST);
    expect(message).not.toContain("10.0.1.5");

    const logged = JSON.stringify(vi.mocked(log.error).mock.calls);
    expect(logged).toContain(TENANT_HOST);
    expect(logged).not.toContain("10.0.1.5");
  });

  it("reports how many of the record set were blocked, not how many were answered", async () => {
    answerWith([
      ["8.8.8.8", IPV4],
      ["127.0.0.1", IPV4],
      ["1.1.1.1", IPV4],
    ]);
    await runLookup(true);

    expect(log.error).toHaveBeenCalledWith(
      expect.stringContaining(EGRESS_LOG_TAG),
      expect.objectContaining({ blockedAddressCount: 1 })
    );
  });
});

describe("pinnedFetch", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    mockDnsLookup.mockReset();
  });

  it("refuses a non-https target before opening a socket", async () => {
    answerWith([["93.184.216.34", IPV4]]);

    await expect(
      pinnedFetch(`http://${TENANT_HOST}/api/v1/delivery`)
    ).rejects.toBeInstanceOf(EgressBlockedError);
    expect(mockDnsLookup).not.toHaveBeenCalled();
  });

  it("refuses a public https host whose DNS answer is internal", async () => {
    answerWith([["127.0.0.1", IPV4]]);

    await expect(
      pinnedFetch(`https://${TENANT_HOST}/api/v1/delivery`, {
        headers: { "X-Auth-Token": "tk_public:sk_secret" },
      })
    ).rejects.toThrow(EgressBlockReason.InternalAddress);
    expect(mockDnsLookup).toHaveBeenCalledWith(
      TENANT_HOST,
      expect.objectContaining({ all: true }),
      expect.any(Function)
    );
  });

  it.each([
    ["loopback", "127.0.0.1", "127.0.0.1"],
    ["an RFC 1918 address", "10.0.1.5", "10.0.1.5"],
    ["the cloud metadata endpoint", "169.254.169.254", "169.254.169.254"],
    ["IPv6 loopback", "[::1]", "::1"],
    ["an IPv6 unique-local address", "[fd00::1]", "fd00::1"],
  ])(
    "refuses a base URL naming %s directly, without any lookup",
    async (_label, host, loggedHost) => {
      answerWith([[UNROUTABLE_PUBLIC_ADDRESS, IPV4]]);

      const thrown = await pinnedFetch(`https://${host}/api/v1/delivery`, {
        headers: { "X-Auth-Token": "tk_public:sk_secret" },
      }).catch((error: unknown) => error);

      expect(thrown).toBeInstanceOf(EgressBlockedError);
      expect((thrown as EgressBlockedError).reason).toBe(
        EgressBlockReason.InternalAddress
      );
      expect(mockDnsLookup).not.toHaveBeenCalled();
      expect(log.error).toHaveBeenCalledWith(
        expect.stringContaining(EGRESS_LOG_TAG),
        expect.objectContaining({
          hostname: loggedHost,
          reason: EgressBlockReason.InternalAddress,
        })
      );
    }
  );

  it.each([
    ["IPv4", UNROUTABLE_PUBLIC_ADDRESS],
    ["IPv6", "[2606:4700::1111]"],
  ])(
    "dials a base URL naming a public %s address directly, without any lookup",
    async (_label, host) => {
      answerWith([[UNROUTABLE_PUBLIC_ADDRESS, IPV4]]);

      const thrown = await pinnedFetch(`https://${host}/api/v1/delivery`, {
        signal: AbortSignal.abort(),
      }).catch((error: unknown) => error);

      expect(thrown).not.toBeInstanceOf(EgressBlockedError);
      expect(loggedAnEgressRefusal()).toBe(false);
      expect(mockDnsLookup).not.toHaveBeenCalled();
    }
  );

  it("reduces a request-level failure to its code", async () => {
    answerWith([["93.184.216.34", IPV4]]);

    const thrown = await pinnedFetch(`https://${TENANT_HOST}/api/v1/delivery`, {
      signal: AbortSignal.abort(),
    }).catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(PenseroEgressTransportError);
    expect((thrown as Error).message).not.toContain(TENANT_HOST);
  });
});

describe("responseFromIncomingMessage", () => {
  it("carries the status, headers and body through", async () => {
    const response = await responseFromIncomingMessage(
      incomingMessage({
        statusCode: 200,
        statusMessage: "OK",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ results: [] }),
      })
    );

    expect(response.ok).toBe(true);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/json");
    await expect(response.json()).resolves.toEqual({ results: [] });
  });

  it("preserves a repeated header rather than collapsing it", async () => {
    const response = await responseFromIncomingMessage(
      incomingMessage({
        statusCode: 200,
        headers: { warning: ['199 - "one"', '199 - "two"'] },
      })
    );

    expect(response.headers.get("warning")).toContain("one");
    expect(response.headers.get("warning")).toContain("two");
  });

  it.each([[301], [302], [303], [307], [308]])(
    "refuses a %i rather than following it",
    async (status) => {
      await expect(
        responseFromIncomingMessage(
          incomingMessage({
            statusCode: status,
            headers: { location: "http://127.0.0.1:8000/v1/delivery" },
          })
        )
      ).rejects.toThrow(EgressBlockReason.RedirectRefused);
    }
  );

  it.each([[204], [304]])(
    "returns %i as a null-body response",
    async (status) => {
      const response = await responseFromIncomingMessage(
        incomingMessage({ statusCode: status })
      );

      expect(response.status).toBe(status);
      expect(response.body).toBeNull();
    }
  );

  it.each([
    ["above the representable range", 600],
    ["at the top of the parser's range", 999],
    ["informational, below the range", 100],
    ["absent, defaulted to 0", 0],
  ])(
    "refuses a %s status rather than throwing while building a Response",
    async (_label, status) => {
      const thrown = await responseFromIncomingMessage(
        incomingMessage({ statusCode: status, body: "{}" })
      ).catch((error: unknown) => error);

      expect(thrown).toBeInstanceOf(EgressBlockedError);
      expect((thrown as EgressBlockedError).reason).toBe(
        EgressBlockReason.UnrepresentableStatus
      );
    }
  );

  it.each([[200], [599]])(
    "still returns %i, the edge of the representable range",
    async (status) => {
      const response = await responseFromIncomingMessage(
        incomingMessage({ statusCode: status, body: "{}" })
      );

      expect(response.status).toBe(status);
    }
  );

  it("returns a provider error status instead of throwing, so the client can classify it", async () => {
    const response = await responseFromIncomingMessage(
      incomingMessage({ statusCode: 404, body: "Not Found" })
    );

    expect(response.ok).toBe(false);
    expect(response.status).toBe(404);
  });

  it("reduces a transport failure to its code, dropping the host it named", async () => {
    const message = incomingMessage({ statusCode: 200, open: true });
    const thrown = responseFromIncomingMessage(message).catch(
      (error: unknown) => error
    );
    message.destroy(
      Object.assign(
        new Error(
          "Hostname/IP does not match certificate's altnames: Host: pensero.tenant-supplied.example. is not in the cert's altnames"
        ),
        { code: "ERR_TLS_CERT_ALTNAME_INVALID" }
      )
    );

    const error = await thrown;
    expect(error).toBeInstanceOf(PenseroEgressTransportError);
    expect((error as Error).message).toContain("ERR_TLS_CERT_ALTNAME_INVALID");
    expect((error as Error).message).not.toContain("pensero.tenant-supplied");
    expect((error as Error).message).not.toContain("altnames");
  });

  it("refuses a response body past the ceiling instead of buffering it", async () => {
    const message = incomingMessage({ statusCode: 200, open: true });
    const thrown = responseFromIncomingMessage(message).catch(
      (error: unknown) => error
    );
    message.write(Buffer.alloc(OVERSIZED_BODY_BYTES));

    const error = await thrown;
    expect(error).toBeInstanceOf(EgressBlockedError);
    expect((error as EgressBlockedError).reason).toBe(
      EgressBlockReason.ResponseTooLarge
    );
  });
});
