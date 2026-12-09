import { describe, expect, it } from "vitest";
import {
  baseUrlDuplicatesDeliveryPath,
  DEFAULT_PENSERO_BASE_URL,
  isInternalHost,
  isPenseroTokenShape,
  isSecureHttpsUrl,
  isSecureOrLoopbackHttpUrl,
  PENSERO_DELIVERY_PATH,
  PenseroCredentialSource,
  resolvePenseroCredential,
} from "../credential";

const ORG_TOKEN = "tk_orgpublic:sk_orgsecret";
const ENV_TOKEN = "tk_envpublic:sk_envsecret";

describe("isPenseroTokenShape", () => {
  it("accepts a tk_<public>:sk_<secret> credential", () => {
    expect(isPenseroTokenShape(ORG_TOKEN)).toBe(true);
  });

  it.each([
    ["missing the sk_ half", "tk_onlypublic"],
    ["missing the tk_ half", "sk_onlysecret"],
    ["halves swapped", "sk_secret:tk_public"],
    ["empty", ""],
    ["a bare word", "not-a-token"],
  ])("rejects a token %s", (_label, value) => {
    expect(isPenseroTokenShape(value)).toBe(false);
  });

  it.each([
    ["leading whitespace", ` ${ORG_TOKEN}`],
    ["trailing whitespace", `${ORG_TOKEN} `],
    ["an embedded newline", `${ORG_TOKEN}\nX-Injected: 1`],
    ["a trailing newline", `${ORG_TOKEN}\n`],
  ])("rejects a token with %s", (_label, value) => {
    expect(isPenseroTokenShape(value)).toBe(false);
  });
});

describe("isSecureOrLoopbackHttpUrl (env var rule)", () => {
  it("accepts https", () => {
    expect(isSecureOrLoopbackHttpUrl("https://pensero.ai/api")).toBe(true);
  });

  it.each([
    ["http://localhost:8000/api"],
    ["http://127.0.0.1:8000/api"],
    ["http://[::1]:8000/api"],
  ])("accepts plaintext loopback %s for local development", (value) => {
    expect(isSecureOrLoopbackHttpUrl(value)).toBe(true);
  });

  it("rejects plaintext http to a non-loopback host", () => {
    expect(isSecureOrLoopbackHttpUrl("http://pensero.ai/api")).toBe(false);
  });

  it("rejects a value that is not an absolute URL", () => {
    expect(isSecureOrLoopbackHttpUrl("/api")).toBe(false);
  });
});

describe("isSecureHttpsUrl (org-supplied rule)", () => {
  it("accepts https", () => {
    expect(isSecureHttpsUrl("https://pensero.example.com/api")).toBe(true);
  });

  it.each([
    ["http://localhost:8000/api"],
    ["http://127.0.0.1:8000/api"],
    ["http://[::1]:8000/api"],
  ])("rejects loopback %s that the env-var rule would accept", (value) => {
    expect(isSecureOrLoopbackHttpUrl(value)).toBe(true);
    expect(isSecureHttpsUrl(value)).toBe(false);
  });

  it("rejects plaintext http to a non-loopback host", () => {
    expect(isSecureHttpsUrl("http://pensero.ai/api")).toBe(false);
  });

  it.each([
    ["loopback by name over https", "https://localhost:8000/api"],
    ["a reserved .localhost name", "https://pensero.localhost/api"],
    ["loopback by v4 address over https", "https://127.0.0.1:8000/api"],
    ["another address in 127.0.0.0/8", "https://127.1.2.3/api"],
    ["v6 loopback over https", "https://[::1]:8000/api"],
    ["the unspecified v4 address", "https://0.0.0.0/api"],
    ["an RFC 1918 10/8 address", "https://10.0.1.5/api"],
    ["an RFC 1918 172.16/12 address", "https://172.20.3.4/api"],
    ["an RFC 1918 192.168/16 address", "https://192.168.1.1/api"],
    ["a CGNAT 100.64/10 address", "https://100.100.0.1/api"],
    ["the cloud metadata endpoint", "https://169.254.169.254/api"],
    ["the GCP metadata name", "https://metadata.google.internal/api"],
    ["an mDNS .local name", "https://pensero.local/api"],
    ["a v6 unique-local address", "https://[fd00::1]/api"],
    ["a v6 link-local address", "https://[fe80::1]/api"],
    ["a v6 site-local address", "https://[fec0::1]/api"],
    ["the top of the v6 site-local range", "https://[feff::1]/api"],
    ["an IPv4-mapped private v6 address", "https://[::ffff:10.0.1.5]/api"],
    ["an IPv4-mapped loopback v6 address", "https://[::ffff:127.0.0.1]/api"],
    ["a NAT64-embedded private address", "https://[64:ff9b::a00:1]/api"],
    ["a NAT64-embedded metadata endpoint", "https://[64:ff9b::a9fe:a9fe]/api"],
    ["a 6to4-embedded private address", "https://[2002:a00:1::]/api"],
    ["a 6to4-embedded loopback address", "https://[2002:7f00:1::1]/api"],
    ["an IPv4-compatible private address", "https://[::a00:105]/api"],
    ["an IPv4-translated private address", "https://[::ffff:0:10.0.1.5]/api"],
    ["an IPv4-translated loopback address", "https://[::ffff:0:127.0.0.1]/api"],
    [
      "an IPv4-translated metadata endpoint",
      "https://[::ffff:0:169.254.169.254]/api",
    ],
    ["loopback written as a decimal integer", "https://2130706433/api"],
    ["loopback written in hex", "https://0x7f000001/api"],
    ["loopback in dotted-shorthand", "https://127.1/api"],
  ])("rejects %s", (_label, value) => {
    expect(isSecureHttpsUrl("https://pensero.ai/api")).toBe(true);
    expect(isSecureHttpsUrl(value)).toBe(false);
  });

  it.each([
    ["the address just below 10/8", "https://9.255.255.255/api"],
    ["the address just above 10/8", "https://11.0.0.1/api"],
    ["the address just below 172.16/12", "https://172.15.0.1/api"],
    ["the address just above 172.16/12", "https://172.32.0.1/api"],
    ["the address just below 100.64/10", "https://100.63.0.1/api"],
    ["the address just above 100.64/10", "https://100.128.0.1/api"],
    ["a public 169.253 address", "https://169.253.0.1/api"],
    ["a public 192.167 address", "https://192.167.1.1/api"],
    ["a host merely CONTAINING localhost", "https://localhost.pensero.ai/api"],
    ["a public v6 address", "https://[2606:4700::1111]/api"],
    ["an IPv4-mapped PUBLIC v6 address", "https://[::ffff:8.8.8.8]/api"],
    ["a NAT64-embedded PUBLIC address", "https://[64:ff9b::808:808]/api"],
    ["a 6to4-embedded PUBLIC address", "https://[2002:5db8:d822::1]/api"],
    ["an IPv4-translated PUBLIC address", "https://[::ffff:0:8.8.8.8]/api"],
    ["the v6 address just below fc00::/7", "https://[fbff::1]/api"],
    ["the v6 address just below fe80::/10", "https://[fe7f::1]/api"],
  ])("still accepts %s", (_label, value) => {
    expect(isSecureHttpsUrl(value)).toBe(true);
  });

  it("does not resolve DNS, so a public name for a private address is accepted", () => {
    expect(isSecureHttpsUrl("https://internal-pensero.example.com/api")).toBe(
      true
    );
  });

  it("rejects a value that is not an absolute URL", () => {
    expect(isSecureHttpsUrl("pensero.ai/api")).toBe(false);
  });

  it.each([
    ["username and password", "https://tk_public:sk_secret@pensero.ai/api"],
    ["a username alone", "https://tk_public@pensero.ai/api"],
    ["an empty username and a password", "https://:sk_secret@pensero.ai/api"],
  ])("rejects an https base URL carrying %s", (_label, value) => {
    expect(isSecureHttpsUrl("https://pensero.ai/api")).toBe(true);
    expect(isSecureHttpsUrl(value)).toBe(false);
  });

  it("would have dropped the userinfo before any request, so storing it only disclosed it", () => {
    expect(new URL("https://tk_public:sk_secret@pensero.ai/api").origin).toBe(
      "https://pensero.ai"
    );
  });
});

describe("isInternalHost literal parsing edges", () => {
  it("treats a dotted quad with an octet past 255 as internal", () => {
    expect(isInternalHost("999.1.1.1")).toBe(true);
    expect(isInternalHost("8.8.8.8")).toBe(false);
  });

  it("parses an uncompressed eight-group IPv6 address", () => {
    expect(isInternalHost("fd00:0:0:0:0:0:0:1")).toBe(true);
    expect(isInternalHost("2001:4860:0:0:0:0:0:8888")).toBe(false);
  });

  it("treats an IPv6 literal with two `::` as unparseable, so not internal", () => {
    expect(isInternalHost("fd00::1::2")).toBe(false);
    expect(isInternalHost("fd00:0:0:0:0:0:0:1::2::3")).toBe(false);
  });

  it("treats a compressed IPv6 literal with more than eight groups as unparseable", () => {
    expect(isInternalHost("fd00:1:2:3:4:5:6:7::8")).toBe(false);
  });

  it("treats an IPv6 literal with a non-hex or missing group as unparseable", () => {
    expect(isInternalHost("fd00::zzzz")).toBe(false);
    expect(isInternalHost("fd00:1:2:3:4:5:6")).toBe(false);
  });

  it("reads a valid trailing dotted quad but rejects one with an octet past 255", () => {
    expect(isInternalHost("::ffff:10.0.0.1")).toBe(true);
    expect(isInternalHost("::ffff:10.0.0.255")).toBe(true);
    expect(isInternalHost("::ffff:172.16.0.1")).toBe(true);
    expect(isInternalHost("::ffff:999.0.0.1")).toBe(false);
    expect(isInternalHost("::ffff:9.256.0.1")).toBe(false);
  });
});

describe("resolvePenseroCredential", () => {
  it("returns null when neither source is configured, so an unconfigured deployment stays a clean no-op", () => {
    expect(resolvePenseroCredential({})).toBeNull();
    expect(
      resolvePenseroCredential({ organization: null, env: { token: null } })
    ).toBeNull();
  });

  it("uses the env credential when the org has no row", () => {
    const resolved = resolvePenseroCredential({
      env: { token: ENV_TOKEN, baseUrl: "https://env.example.com/api" },
    });

    expect(resolved?.token).toBe(ENV_TOKEN);
    expect(resolved?.baseUrl).toBe("https://env.example.com/api");
    expect(resolved?.tokenSource).toBe(PenseroCredentialSource.Environment);
  });

  it("prefers the org token over the env token when both exist", () => {
    const resolved = resolvePenseroCredential({
      organization: { token: ORG_TOKEN },
      env: { token: ENV_TOKEN },
    });

    expect(resolved?.token).toBe(ORG_TOKEN);
    expect(resolved?.tokenSource).toBe(PenseroCredentialSource.Organization);
  });

  it("prefers the org base URL over the env base URL when both exist", () => {
    const resolved = resolvePenseroCredential({
      organization: {
        token: ORG_TOKEN,
        baseUrl: "https://org.example.com/api",
      },
      env: { token: ENV_TOKEN, baseUrl: "https://env.example.com/api" },
    });

    expect(resolved?.baseUrl).toBe("https://org.example.com/api");
    expect(resolved?.baseUrlSource).toBe(PenseroCredentialSource.Organization);
  });

  it("keeps the env base URL when the org supplies only a token", () => {
    const resolved = resolvePenseroCredential({
      organization: { token: ORG_TOKEN },
      env: { token: ENV_TOKEN, baseUrl: "https://selfhosted.example.com/api" },
    });

    expect(resolved?.token).toBe(ORG_TOKEN);
    expect(resolved?.tokenSource).toBe(PenseroCredentialSource.Organization);
    expect(resolved?.baseUrl).toBe("https://selfhosted.example.com/api");
    expect(resolved?.baseUrlSource).toBe(PenseroCredentialSource.Environment);
  });

  it("treats an explicitly null org base URL as inheriting, not as clearing to the built-in default", () => {
    const resolved = resolvePenseroCredential({
      organization: { token: ORG_TOKEN, baseUrl: null },
      env: { token: ENV_TOKEN, baseUrl: "https://selfhosted.example.com/api" },
    });

    expect(resolved?.baseUrl).toBe("https://selfhosted.example.com/api");
  });

  it("treats a blank stored base URL as absent rather than as an org-supplied value", () => {
    const resolved = resolvePenseroCredential({
      organization: { token: ORG_TOKEN, baseUrl: "   " },
      env: { token: ENV_TOKEN, baseUrl: "https://selfhosted.example.com/api" },
    });

    expect(resolved?.baseUrl).toBe("https://selfhosted.example.com/api");
    expect(resolved?.baseUrlSource).toBe(PenseroCredentialSource.Environment);
  });

  it("treats a blank org token as absent rather than as an unconfigured integration", () => {
    const resolved = resolvePenseroCredential({
      organization: { token: "   " },
      env: { token: ENV_TOKEN },
    });

    expect(resolved?.token).toBe(ENV_TOKEN);
    expect(resolved?.tokenSource).toBe(PenseroCredentialSource.Environment);
  });

  it("rejects an https base URL carrying a query string or fragment", () => {
    expect(isSecureHttpsUrl("https://pensero.example.com/api")).toBe(true);
    expect(isSecureHttpsUrl("https://pensero.example.com/api?x=1")).toBe(false);
    expect(isSecureHttpsUrl("https://pensero.example.com/api#frag")).toBe(
      false
    );
  });

  it("falls back to the built-in default base URL and says so", () => {
    const resolved = resolvePenseroCredential({
      organization: { token: ORG_TOKEN },
    });

    expect(resolved?.baseUrl).toBe(DEFAULT_PENSERO_BASE_URL);
    expect(resolved?.baseUrlSource).toBe(PenseroCredentialSource.Default);
    expect(resolved?.baseUrlSource).not.toBe(
      PenseroCredentialSource.Environment
    );
  });
});

describe("baseUrlDuplicatesDeliveryPath", () => {
  it("catches the exact value the incident org had stored", () => {
    expect(
      baseUrlDuplicatesDeliveryPath(
        `${DEFAULT_PENSERO_BASE_URL}${PENSERO_DELIVERY_PATH}`
      )
    ).toBe(true);
    expect(
      baseUrlDuplicatesDeliveryPath("https://pensero.ai/api/v1/delivery")
    ).toBe(true);
  });

  it("catches the trailing-slash spellings of the same paste", () => {
    expect(
      baseUrlDuplicatesDeliveryPath("https://pensero.ai/api/v1/delivery/")
    ).toBe(true);
    expect(
      baseUrlDuplicatesDeliveryPath("https://pensero.ai/api/v1/delivery///")
    ).toBe(true);
  });

  it("leaves a case-varying path alone, because it does NOT double", () => {
    expect(
      baseUrlDuplicatesDeliveryPath("https://pensero.ai/api/V1/Delivery")
    ).toBe(false);
    expect(
      baseUrlDuplicatesDeliveryPath("https://pensero.ai/api/v1/Delivery")
    ).toBe(false);
    expect(
      baseUrlDuplicatesDeliveryPath("https://pensero.ai/api/v1/delivery")
    ).toBe(true);
  });

  it.each([
    ["the canonical base", DEFAULT_PENSERO_BASE_URL],
    ["a two-segment tenant base", "https://tenant.example/private/customer-42"],
    ["a base with no path at all", "https://pensero.ai"],
    ["a similar segment elsewhere", "https://pensero.ai/v1/delivery-hub/api"],
    ["a pluralized lookalike", "https://pensero.ai/api/v1/deliveries"],
    ["an unseparated lookalike", "https://pensero.ai/somethingv1/delivery"],
    ["the endpoint's tail alone", "https://pensero.ai/api/delivery"],
  ])("leaves %s alone", (_label, value) => {
    expect(baseUrlDuplicatesDeliveryPath(value)).toBe(false);
  });

  it("does not throw on a value that is not a URL at all", () => {
    expect(baseUrlDuplicatesDeliveryPath("not a url")).toBe(false);
    expect(baseUrlDuplicatesDeliveryPath("/v1/delivery")).toBe(false);
  });
});
