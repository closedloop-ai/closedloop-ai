import { DESKTOP_AUTHORIZE_QUERY_PARAMS } from "@repo/api/src/types/desktop-authorize-url";
import { describe, expect, it } from "vitest";
import { SENSITIVE_QUERY_PARAMS } from "./sensitive-query-params";

const EXPECTED_SAFE_WIRE_NAMES = [
  "code_challenge_method",
  "platform",
  "provider",
  "framing",
];

describe("SENSITIVE_QUERY_PARAMS", () => {
  it("masks every secret-, identifier-, and PII-bearing desktop authorize param", () => {
    expect(SENSITIVE_QUERY_PARAMS).toEqual(
      expect.arrayContaining([
        DESKTOP_AUTHORIZE_QUERY_PARAMS.state,
        DESKTOP_AUTHORIZE_QUERY_PARAMS.codeChallenge,
        DESKTOP_AUTHORIZE_QUERY_PARAMS.redirectUri,
        DESKTOP_AUTHORIZE_QUERY_PARAMS.gatewayId,
        DESKTOP_AUTHORIZE_QUERY_PARAMS.gatewayPublicKey,
        DESKTOP_AUTHORIZE_QUERY_PARAMS.deviceName,
        DESKTOP_AUTHORIZE_QUERY_PARAMS.emailHint,
      ])
    );
  });

  it("masks the desktop pairing authorization code", () => {
    expect(SENSITIVE_QUERY_PARAMS).toContain("code");
  });

  it("masks the signed-out detour's nested redirect target", () => {
    expect(SENSITIVE_QUERY_PARAMS).toContain("redirect_url");
  });

  it("leaves the four non-identifying flow dimensions readable", () => {
    for (const wireName of EXPECTED_SAFE_WIRE_NAMES) {
      expect(SENSITIVE_QUERY_PARAMS).not.toContain(wireName);
    }
  });

  it("fails closed: any authorize param that is not explicitly safe is masked", () => {
    const safe = new Set(EXPECTED_SAFE_WIRE_NAMES);
    const mustBeMasked = Object.values(DESKTOP_AUTHORIZE_QUERY_PARAMS).filter(
      (wireName) => !safe.has(wireName)
    );

    expect(SENSITIVE_QUERY_PARAMS).toEqual(
      expect.arrayContaining(mustBeMasked)
    );
  });
});
