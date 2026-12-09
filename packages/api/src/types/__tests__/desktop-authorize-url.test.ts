import { describe, expect, it } from "vitest";
import { toBase64Url } from "../base64url";
import { desktopAuthorizePathCases } from "../desktop-authorize-path.test-fixtures.ts";
import {
  DesktopSignInFraming,
  DesktopSignInMethod,
  DesktopSignInProvider,
  decodeDesktopEmailHint,
  decodeDesktopGatewayPublicKey,
  encodeDesktopEmailHint,
  encodeDesktopGatewayPublicKey,
  isDesktopAuthorizePathname,
  parseDesktopSignInFraming,
  parseDesktopSignInMethod,
  providerForSignInMethod,
} from "../desktop-authorize-url";

const PEM =
  "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAabc123+/def==\n-----END PUBLIC KEY-----";

const FRAGILE_CHARS_RE = /[+/= \n\r]/;

describe("encodeDesktopGatewayPublicKey / decodeDesktopGatewayPublicKey", () => {
  it("round-trips a multi-line PEM byte-for-byte", () => {
    expect(
      decodeDesktopGatewayPublicKey(encodeDesktopGatewayPublicKey(PEM))
    ).toBe(PEM);
  });

  it("emits a URL-safe value with no character a redirect can mangle", () => {
    expect(encodeDesktopGatewayPublicKey(PEM)).not.toMatch(FRAGILE_CHARS_RE);
  });

  it("survives the query-decode transforms that corrupt a raw PEM", () => {
    const encoded = encodeDesktopGatewayPublicKey(PEM);
    const afterRedirectHops = encoded.replaceAll("\n", "").replaceAll(" ", "+");
    expect(afterRedirectHops).toBe(encoded);
    expect(decodeDesktopGatewayPublicKey(afterRedirectHops)).toBe(PEM);
  });

  it("returns null for a value that is not valid base64url", () => {
    expect(decodeDesktopGatewayPublicKey("%%% not base64url %%%")).toBeNull();
  });

  it("returns null for an empty value", () => {
    expect(decodeDesktopGatewayPublicKey("")).toBeNull();
  });
});

describe("parseDesktopSignInMethod", () => {
  it("accepts every known method, email included", () => {
    expect(parseDesktopSignInMethod("github")).toBe(DesktopSignInMethod.GitHub);
    expect(parseDesktopSignInMethod("google")).toBe(DesktopSignInMethod.Google);
    expect(parseDesktopSignInMethod("email")).toBe(DesktopSignInMethod.Email);
  });

  it("rejects absent and unrecognized values", () => {
    expect(parseDesktopSignInMethod(null)).toBeNull();
    expect(parseDesktopSignInMethod(undefined)).toBeNull();
    expect(parseDesktopSignInMethod("")).toBeNull();
    expect(parseDesktopSignInMethod("gitlab")).toBeNull();
  });
});

describe("providerForSignInMethod", () => {
  it("maps each social method to its OAuth provider", () => {
    expect(providerForSignInMethod(DesktopSignInMethod.GitHub)).toBe(
      DesktopSignInProvider.GitHub
    );
    expect(providerForSignInMethod(DesktopSignInMethod.Google)).toBe(
      DesktopSignInProvider.Google
    );
  });

  it("returns null for email, which has no OAuth strategy", () => {
    expect(providerForSignInMethod(DesktopSignInMethod.Email)).toBeNull();
  });
});

describe("encodeDesktopEmailHint / decodeDesktopEmailHint", () => {
  it("round-trips a plus-addressed email byte-for-byte", () => {
    const email = "kerensa+desktop@closedloop.ai";
    const encoded = encodeDesktopEmailHint(email);
    expect(encoded).not.toBeNull();
    expect(decodeDesktopEmailHint(encoded)).toBe(email);
  });

  it("trims surrounding whitespace before encoding", () => {
    const encoded = encodeDesktopEmailHint("  dev@company.com  ");
    expect(decodeDesktopEmailHint(encoded)).toBe("dev@company.com");
  });

  it("refuses to encode an implausible or oversize value", () => {
    expect(encodeDesktopEmailHint("")).toBeNull();
    expect(encodeDesktopEmailHint("not-an-email")).toBeNull();
    expect(encodeDesktopEmailHint("two words@company.com")).toBeNull();
    expect(encodeDesktopEmailHint(`${"a".repeat(255)}@b.com`)).toBeNull();
  });

  it("returns null for non-ASCII and control-character addresses instead of throwing", () => {
    expect(encodeDesktopEmailHint("用户@example.com")).toBeNull();
    expect(encodeDesktopEmailHint("café@example.com")).toBeNull();
    expect(encodeDesktopEmailHint("a\u0000b@example.com")).toBeNull();
  });

  it("rejects absent, malformed, and implausible incoming values", () => {
    expect(decodeDesktopEmailHint(null)).toBeNull();
    expect(decodeDesktopEmailHint(undefined)).toBeNull();
    expect(decodeDesktopEmailHint("")).toBeNull();
    expect(decodeDesktopEmailHint("%%% not base64url %%%")).toBeNull();
    expect(decodeDesktopEmailHint(toBase64Url("just words"))).toBeNull();
    expect(decodeDesktopEmailHint(toBase64Url("café@example.com"))).toBeNull();
  });
});

describe("DesktopSignInProvider ⊆ DesktopSignInMethod", () => {
  it("keeps every provider value a valid method value", () => {
    for (const provider of Object.values(DesktopSignInProvider)) {
      expect(parseDesktopSignInMethod(provider)).toBe(provider);
    }
  });
});

describe("parseDesktopSignInFraming", () => {
  it("accepts only the known framings", () => {
    for (const framing of Object.values(DesktopSignInFraming)) {
      expect(parseDesktopSignInFraming(framing)).toBe(framing);
    }
  });

  it("rejects unknown, empty, and absent values", () => {
    expect(parseDesktopSignInFraming("sideways")).toBeNull();
    expect(parseDesktopSignInFraming("")).toBeNull();
    expect(parseDesktopSignInFraming(null)).toBeNull();
    expect(parseDesktopSignInFraming(undefined)).toBeNull();
  });
});

describe("isDesktopAuthorizePathname", () => {
  it.each(desktopAuthorizePathCases)("$name", ({ pathname, expected }) => {
    expect(isDesktopAuthorizePathname(pathname)).toBe(expected);
  });
});
