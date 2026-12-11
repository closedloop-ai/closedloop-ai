import { describe, expect, it } from "vitest";
import {
  type BoundedSecretValueFamily,
  SECRET_VALUE_BOUNDED_SOURCE,
  SECRET_VALUE_FAMILY_SOURCE,
  SECRET_VALUE_PATTERN,
  SECRET_VALUE_REPLACE_PATTERN,
  SECRET_VALUE_SELF_ANCHORED_SOURCE,
  type SecretValueFamily,
  type SelfAnchoredSecretValueFamily,
  UNBOUNDED_SECRET_VALUE_PATTERN,
} from "./secret-value-pattern";

const SECRET_FIXTURES: Record<SecretValueFamily, string> = {
  bearerToken: "Bearer abcdef0123456789ABCDEF",
  jwt: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NSJ9.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk",
  googleAccessToken: "ya29.a0AfH6SMBx7Qm-3lKd_9Zt",
  googleRefreshToken: "1//04dXm9_Kq2LpZr7TnVw3Ye8Bs",
  sendGridKey: "SG.aBcDeFgHiJkLmNoP.qRsTuVwXyZ0123456789abcdefghij",
  githubFineGrainedPat: "github_pat_11ABCDEFG0abcdefghij1234",
  githubToken: "gho_0123456789abcdef0123456789abcdef",
  gitlabPat: "glpat-abcdefghij1234567890",
  npmToken: "npm_abcdefghij1234567890AB",
  resendKey: "re_abcdefghij1234",
  openaiKey: "sk-proj-abcdefghij1234",
  stripeKey: "sk_live_abc123def456",
  slackToken: "xoxb-1234567890-abcdef",
  huggingFaceToken: "hf_aBcDeFgHiJkLmNoPqRsT01",
  groqKey: "gsk_aBcDeFgHiJkLmNoPqRsT01",
  databricksToken: "dapi0123456789abcdef0123456789abcdef",
  figmaToken: "figd_aBcDeFgHiJ-kLmNoPqRsT_01",
  linearApiKey: "lin_api_aBcDeFgHiJkLmNoPqRsT01",
};

const SELF_ANCHORED_FIXTURES: Record<SelfAnchoredSecretValueFamily, string> = {
  pemPrivateKeyBlock:
    "-----BEGIN RSA PRIVATE KEY----- MIIBOgIBAAJBAKj34GkxFhD90vcNLYLI -----END RSA PRIVATE KEY-----",
};

const BOUNDED_FIXTURES: Record<BoundedSecretValueFamily, string> = {
  urlUserinfoCredential: "postgres://svc_user:s3cr3t-pw@",
};

type SecretCase = { family: string; value: string; alternative: RegExp };

function toCases(
  fixtures: Record<string, string>,
  sources: Record<string, string>
): SecretCase[] {
  return Object.entries(fixtures).map(([family, value]) => ({
    family,
    value,
    alternative: new RegExp(`^(?:${sources[family]})$`, "i"),
  }));
}

const SECRET_CASES: readonly SecretCase[] = [
  ...toCases(SECRET_FIXTURES, SECRET_VALUE_FAMILY_SOURCE),
  ...toCases(SELF_ANCHORED_FIXTURES, SECRET_VALUE_SELF_ANCHORED_SOURCE),
  ...toCases(BOUNDED_FIXTURES, SECRET_VALUE_BOUNDED_SOURCE),
];

const UNBOUNDED_CASES: readonly SecretCase[] = [
  ...toCases(SECRET_FIXTURES, SECRET_VALUE_FAMILY_SOURCE),
  ...toCases(SELF_ANCHORED_FIXTURES, SECRET_VALUE_SELF_ANCHORED_SOURCE),
];

const BENIGN_FIXTURES: ReadonlyArray<{ reason: string; value: string }> = [
  {
    reason: "a slash-heavy file path resembling the 1// refresh-token rule",
    value: "failed reading /1//some/long/path/segments/here",
  },
  {
    reason: "a prefix with nothing after it is below every minimum length",
    value: "saw ya29. and gho_ and sk_live_ prefixes with no token",
  },
  {
    reason: "a token body one character below its family's minimum length",
    value: "npm_abcdefghij123456789",
  },
  {
    reason:
      "an eyJ-prefixed base64 JSON blob carrying no JWT segment separator",
    value: "eyJzb3VyY2VDb21taXQiOiI1N2U0MzE1YmY0OWUyYzU0ZjUzMmIzNzM0NTQ3OGJk",
  },
  {
    reason: "a URL with a port and no userinfo credential",
    value: "failed calling http://localhost:4318/v1/traces",
  },
  {
    reason: "a userinfo-shaped run inside a URL path rather than its authority",
    value: "https://api.test/user:pass@example.com/a",
  },
  {
    reason: "a URL with a port whose QUERY merely contains an `@`",
    value: "failed calling http://localhost:4318?email=user@example.com",
  },
  {
    reason: "a URL with a port whose FRAGMENT merely contains an `@`",
    value: "failed calling http://localhost:4318#owner@example.com",
  },
  {
    reason: "a PEM block that is a public certificate, not a private key",
    value:
      "-----BEGIN CERTIFICATE----- MIIBkTCB+wIJAKj34 -----END CERTIFICATE-----",
  },
  {
    reason: "a PGP block that is a public key, not a private key",
    value:
      "-----BEGIN PGP PUBLIC KEY BLOCK----- mQINBFtx3wgBEAC -----END PGP PUBLIC KEY BLOCK-----",
  },
  {
    reason: "a JWT whose second segment is one character below the floor",
    value: "eyJhbGciOiJIUzI1NiJ9.abcdefg.signaturebytesgohere",
  },
  {
    reason: "a SendGrid key whose id segment is one character below the floor",
    value: "SG.abcdefghij12345.qRsTuVwXyZ0123456789abcdef",
  },
  {
    reason: "a URL whose scheme runs one character past the length cap",
    value: "abcdefghijklmnopq://user:pw@host/path",
  },
  {
    reason: "vendor bodies one character below each family's floor",
    value:
      "hf_abcdefghijklmnopqrs gsk_abcdefghijklmnopqrs figd_abcdefghijklmnopqrs lin_api_abcdefghijklmnopqrs dapi0123456789abcdef0123456789abcde",
  },
];

describe("SECRET_VALUE_FAMILY_SOURCE", () => {
  it.each(SECRET_CASES)("$family matches its own fixture", (secretCase) => {
    expect(secretCase.alternative.test(secretCase.value)).toBe(true);
  });
});

describe("SECRET_VALUE_PATTERN", () => {
  it("assembles byte-for-byte to the pinned source", () => {
    expect(SECRET_VALUE_PATTERN.source).toBe(
      String.raw`(?:\b(?:bearer\s+[A-Za-z0-9._~+\/-]{12,}=*|eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*){0,3}|ya29\.[A-Za-z0-9._~+-]{10,}=*|1\/\/[A-Za-z0-9._~+-]{20,}=*|SG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}|github_pat_[A-Za-z0-9_]{20,}|gh[oprsu]_[A-Za-z0-9_]{20,}|glpat-[A-Za-z0-9_-]{20,}|npm_[A-Za-z0-9]{20,}|re_[A-Za-z0-9_]{10,}|sk-(?:proj-)?[A-Za-z0-9_-]{6,}|sk_(?:live|test)_[A-Za-z0-9]{6,}|xox[baprs]-[A-Za-z0-9-]{10,}|hf_[A-Za-z0-9]{20,}|gsk_[A-Za-z0-9]{20,}|dapi[a-fA-F0-9]{32,}|figd_[A-Za-z0-9_-]{20,}|lin_api_[A-Za-z0-9]{20,})\b|-----BEGIN(?:[A-Z ]+)?PRIVATE KEY(?: BLOCK)?-----(?:[\s\S]*?-----END(?:[A-Z ]+)?PRIVATE KEY(?: BLOCK)?-----|[^\n]*(?:\n[A-Za-z0-9+/=]+(?=\n|$))*)|\b[a-z][a-z0-9+.-]{0,15}:\/\/[^\s\/:@?#]*:[^\s\/@?#]+@)`
    );
  });

  it("still matches a userinfo credential whose URL carries a query", () => {
    expect(
      SECRET_VALUE_PATTERN.test(
        "dial postgres://svc:hunter2pw@db.internal:5432/app?sslmode=require"
      )
    ).toBe(true);
  });

  it.each(SECRET_CASES)("matches an embedded $family", (secretCase) => {
    expect(
      SECRET_VALUE_PATTERN.test(`context before ${secretCase.value} after`)
    ).toBe(true);
  });

  it.each(BENIGN_FIXTURES)("leaves alone $reason", ({ value }) => {
    expect(SECRET_VALUE_PATTERN.test(value)).toBe(false);
  });

  it("matches a SEGMENTED Resend key whose first segment is under 10 chars (ISS-6992)", () => {
    const segmented = "re_Ci3boZv4_JQZgKbF8xN2Yh7pQrTvWxYz";
    expect(
      new RegExp(`^(?:${SECRET_VALUE_FAMILY_SOURCE.resendKey})$`, "i").test(
        segmented
      )
    ).toBe(true);
    expect(
      SECRET_VALUE_PATTERN.test(`send failed for ${segmented} at 500`)
    ).toBe(true);
  });

  it("matches a GitHub ghr_ refresh token (ISS-6992)", () => {
    const refreshToken = "ghr_0123456789abcdef0123456789abcdef";
    expect(
      new RegExp(`^(?:${SECRET_VALUE_FAMILY_SOURCE.githubToken})$`, "i").test(
        refreshToken
      )
    ).toBe(true);
    expect(SECRET_VALUE_PATTERN.test(`refresh with ${refreshToken}`)).toBe(
      true
    );
  });

  it("matches a PEM private-key block truncated by an upstream length cap (ISS-6993)", () => {
    expect(
      SECRET_VALUE_PATTERN.test(
        "config: -----BEGIN OPENSSH PRIVATE KEY----- b3BlbnNzaC1rZXktdjEAAAAABG5vbmU"
      )
    ).toBe(true);
  });

  it("matches a PGP-armored private key block (ISS-6993)", () => {
    expect(
      SECRET_VALUE_PATTERN.test(
        "-----BEGIN PGP PRIVATE KEY BLOCK-----\nVersion: GnuPG v1\n\nlQOYBFtx3wgBCAC1v9dq5f3v2z8x\n-----END PGP PRIVATE KEY BLOCK-----"
      )
    ).toBe(true);
  });

  it("matches a bare PKCS8 header carrying no algorithm word (ISS-6993)", () => {
    expect(
      SECRET_VALUE_PATTERN.test(
        "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----"
      )
    ).toBe(true);
  });

  it("matches a 5-segment compact JWE, not just its first three (ISS-6993)", () => {
    const jwe =
      "eyJhbGciOiJSU0EtT0FFUCJ9.QR9BdEtleU1hdGVyaWFs.aXZpdml2aXZpdg.Y2lwaGVydGV4dGJ5dGVz.dGFnYnl0ZXNoZXJl";
    expect(
      `sent ${jwe} onward`.replace(SECRET_VALUE_REPLACE_PATTERN, "[redacted]")
    ).toBe("sent [redacted] onward");
  });

  it("matches an alg:none JWS whose signature segment is empty (ISS-6993)", () => {
    expect(
      SECRET_VALUE_PATTERN.test(
        "token eyJhbGciOiJub25lIn0.eyJzdWIiOiIxMjM0In0."
      )
    ).toBe(true);
  });

  it.each([
    {
      host: "a bare hostname carrying no dot",
      value: "dial redis://:s3cr3tpw@localhost:6379",
      expected: "dial [redacted]localhost:6379",
    },
    {
      host: "a bare compose service name",
      value: "dial postgres://user:s3cr3tpw@db",
      expected: "dial [redacted]db",
    },
    {
      host: "a dotted host",
      value: "dial postgres://svc_user:s3cr3tpw@db.example.com:5432/app",
      expected: "dial [redacted]db.example.com:5432/app",
    },
    {
      host: "an IPv4 literal",
      value: "dial redis://:s3cr3tpw@127.0.0.1:6379",
      expected: "dial [redacted]127.0.0.1:6379",
    },
    {
      host: "a bracketed IPv6 literal",
      value: "dial redis://:s3cr3tpw@[::1]:6379",
      expected: "dial [redacted][::1]:6379",
    },
  ])(
    "scrubs a userinfo credential pointed at $host (ISS-7086)",
    ({ value, expected }) => {
      expect(
        new RegExp(
          `^(?:${SECRET_VALUE_BOUNDED_SOURCE.urlUserinfoCredential})`,
          "i"
        ).test(value.slice("dial ".length))
      ).toBe(true);
      expect(value.replace(SECRET_VALUE_REPLACE_PATTERN, "[redacted]")).toBe(
        expected
      );
      expect(
        value.replace(SECRET_VALUE_REPLACE_PATTERN, "[redacted]")
      ).not.toContain("s3cr3tpw");
    }
  );

  it("matches a mongodb+srv:// userinfo credential (ISS-6993)", () => {
    expect(
      "dial mongodb+srv://svc:pw123@cluster0.example.net/db".replace(
        SECRET_VALUE_REPLACE_PATTERN,
        "[redacted]"
      )
    ).toBe("dial [redacted]cluster0.example.net/db");
  });
});

describe("UNBOUNDED_SECRET_VALUE_PATTERN", () => {
  it.each(UNBOUNDED_CASES)(
    "still matches an unbounded $family",
    (secretCase) => {
      expect(
        UNBOUNDED_SECRET_VALUE_PATTERN.test(`context ${secretCase.value} after`)
      ).toBe(true);
    }
  );

  it.each(toCases(BOUNDED_FIXTURES, SECRET_VALUE_BOUNDED_SOURCE))(
    "excludes the bounded $family so its consumer can substitute in place",
    (secretCase) => {
      expect(
        SECRET_VALUE_PATTERN.test(`context ${secretCase.value} after`)
      ).toBe(true);
      expect(
        UNBOUNDED_SECRET_VALUE_PATTERN.test(`context ${secretCase.value} after`)
      ).toBe(false);
    }
  );

  it("is non-global, like its parent, so repeated .test() calls stay stateless", () => {
    expect(UNBOUNDED_SECRET_VALUE_PATTERN.global).toBe(false);
  });

  it("is non-global so repeated .test() calls stay stateless", () => {
    expect(SECRET_VALUE_PATTERN.global).toBe(false);
    const value = "auth: Bearer abcdef0123456789ABCDEF";
    expect(SECRET_VALUE_PATTERN.test(value)).toBe(true);
    expect(SECRET_VALUE_PATTERN.test(value)).toBe(true);
  });
});

describe("SECRET_VALUE_REPLACE_PATTERN", () => {
  it("is the same expression as SECRET_VALUE_PATTERN, only global", () => {
    expect(SECRET_VALUE_REPLACE_PATTERN.source).toBe(
      SECRET_VALUE_PATTERN.source
    );
    expect(SECRET_VALUE_REPLACE_PATTERN.global).toBe(true);
    expect(SECRET_VALUE_REPLACE_PATTERN.ignoreCase).toBe(
      SECRET_VALUE_PATTERN.ignoreCase
    );
  });

  it.each(SECRET_CASES)("scrubs a $family", (secretCase) => {
    expect(
      `context before ${secretCase.value} after`.replace(
        SECRET_VALUE_REPLACE_PATTERN,
        "[redacted]"
      )
    ).toBe("context before [redacted] after");
  });

  it("scrubs every occurrence, not just the first", () => {
    expect(
      "a sk_live_abc123def456 and gho_0123456789abcdef0123456789abcdef".replace(
        SECRET_VALUE_REPLACE_PATTERN,
        "[redacted]"
      )
    ).toBe("a [redacted] and [redacted]");
  });
});
