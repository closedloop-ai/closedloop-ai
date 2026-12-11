import { afterEach, describe, expect, it, vi } from "vitest";
import { isSensitiveKey, redactLogValue, redactSensitiveText } from "../redact";
import { importLogWithFetch, parseFlushedBody } from "./test-helpers";

const REDACTED = "[redacted]";

describe("isSensitiveKey", () => {
  it("matches secret/auth/PII key names regardless of casing or separators", () => {
    for (const key of [
      "apiKey",
      "api_key",
      "API-KEY",
      "datadogApiKey",
      "accessToken",
      "refresh_token",
      "sessionToken",
      "token",
      "password",
      "passphrase",
      "clientSecret",
      "secret",
      "authorization",
      "Cookie",
      "setCookieHeader",
      "userEmail",
      "email",
      "awsSecretAccessKey",
      "credentials",
    ]) {
      expect(isSensitiveKey(key)).toBe(true);
    }
  });

  it("does NOT match token-count metric fields or other benign keys", () => {
    for (const key of [
      "inputTokens",
      "outputTokens",
      "totalTokens",
      "tokenUsage",
      "tokenCount",
      "category",
      "model",
      "reason",
      "surface",
      "message",
      "level",
      "durationMs",
      "",
    ]) {
      expect(isSensitiveKey(key)).toBe(false);
    }
  });
});

describe("redactSensitiveText", () => {
  it("scrubs secret-shaped tokens embedded in free text", () => {
    expect(
      redactSensitiveText("auth: Bearer abcdef0123456789ABCDEF")
    ).toContain(REDACTED);
    expect(redactSensitiveText("key is sk_live_abc123def456")).toBe(
      `key is ${REDACTED}`
    );
    expect(
      redactSensitiveText("token gho_0123456789abcdef0123456789abcdef")
    ).toBe(`token ${REDACTED}`);
  });

  it("scrubs EVERY secret in one string, not just the first", () => {
    // string and ships the rest to the Datadog intake and the console line —
    // every other case above carries a single secret, so all of them stay green
    // under that mutation. This one does not.
    expect(
      redactSensitiveText(
        "a sk_live_abc123def456 and gho_0123456789abcdef0123456789abcdef"
      )
    ).toBe(`a ${REDACTED} and ${REDACTED}`);
  });

  it("scrubs a bare Google OAuth access token carrying no Bearer prefix", () => {
    expect(
      redactSensitiveText("Invalid Credentials: ya29.a0AfH6SMBx7Qm-3lKd_9Zt")
    ).toBe(`Invalid Credentials: ${REDACTED}`);
  });

  it("scrubs a Google refresh token", () => {
    expect(
      redactSensitiveText("refresh failed for 1//04dXm9_Kq2LpZr7TnVw3Ye8Bs")
    ).toBe(`refresh failed for ${REDACTED}`);
  });

  it("leaves a slash-heavy file path alone despite the Google token rule", () => {
    const path = "failed reading /1//some/long/path/segments/here";
    expect(redactSensitiveText(path)).toBe(path);
  });

  it("scrubs email addresses", () => {
    expect(redactSensitiveText("from user jane.doe@example.com here")).toBe(
      `from user ${REDACTED} here`
    );
  });

  it("leaves benign text untouched", () => {
    const text = "loaded 5 rows in 12ms for category=db.query";
    expect(redactSensitiveText(text)).toBe(text);
  });
});

// and the console line (then read by the Vercel log drain) in clear. Those are
// exactly the hosts a local or development connection string carries.

describe("redactSensitiveText — URL userinfo credentials (ISS-7086)", () => {
  const PASSWORD = "s3cr3tpw";

  it("scrubs the credential when the host is a bare hostname with no dot", () => {
    expect(
      redactSensitiveText(`dial redis://:${PASSWORD}@localhost:6379`)
    ).toBe(`dial ${REDACTED}localhost:6379`);
  });

  it("scrubs the credential for the bare hostnames a compose file actually uses", () => {
    expect(redactSensitiveText(`postgres://user:${PASSWORD}@db`)).toBe(
      `${REDACTED}db`
    );
    expect(redactSensitiveText(`amqp://user:${PASSWORD}@rabbitmq`)).toBe(
      `${REDACTED}rabbitmq`
    );
  });

  it("still scrubs the credential when the host IS dotted (regression guard)", () => {
    expect(
      redactSensitiveText(
        `dial postgres://svc_user:${PASSWORD}@db.example.com:5432/app`
      )
    ).toBe(`dial ${REDACTED}db.example.com:5432/app`);
  });

  it("scrubs the credential when the host is an IPv4 literal", () => {
    expect(
      redactSensitiveText(`dial redis://:${PASSWORD}@127.0.0.1:6379`)
    ).toBe(`dial ${REDACTED}127.0.0.1:6379`);
  });

  it("scrubs the credential when the host is a bracketed IPv6 literal", () => {
    expect(redactSensitiveText(`dial redis://:${PASSWORD}@[::1]:6379`)).toBe(
      `dial ${REDACTED}[::1]:6379`
    );
  });

  it("leaves a credential-free URL alone at every one of those host shapes", () => {
    const bareHost = "dial redis://localhost:6379 timed out";
    expect(redactSensitiveText(bareHost)).toBe(bareHost);

    expect(
      redactSensitiveText("dial redis://localhost:6379#owner@example.com")
    ).toBe(`dial redis://localhost:6379#${REDACTED}`);

    expect(
      redactSensitiveText("POST http://[::1]:4318#owner@example.com")
    ).toBe(`POST http://[::1]:4318#${REDACTED}`);
    expect(
      redactSensitiveText("GET http://127.0.0.1:8080?email=ops@example.com")
    ).toBe(`GET http://127.0.0.1:8080?email=${REDACTED}`);
  });
});

describe("redactLogValue", () => {
  it("redacts the whole value when the key is sensitive", () => {
    expect(redactLogValue("apiKey", "sk_live_xyz")).toBe(REDACTED);
    expect(redactLogValue("accessToken", "anything-at-all")).toBe(REDACTED);
    expect(redactLogValue("password", 12_345)).toBe(REDACTED);
  });

  it("preserves null/undefined for sensitive keys (don't fabricate a value)", () => {
    expect(redactLogValue("apiKey", undefined)).toBeUndefined();
    expect(redactLogValue("apiKey", null)).toBeNull();
  });

  it("emits no marker when a sensitive key holds empty/blank content (AGENTS.md)", () => {
    expect(redactLogValue("apiKey", "")).toBe("");
    expect(redactLogValue("password", "   ")).toBe("   ");
  });

  it("scrubs secret-shaped string values under benign keys", () => {
    expect(redactLogValue("note", "contact ops@example.com")).toBe(
      `contact ${REDACTED}`
    );
  });

  it("passes through non-sensitive scalar values", () => {
    expect(redactLogValue("inputTokens", 100)).toBe(100);
    expect(redactLogValue("category", "db.query")).toBe("db.query");
  });
});

describe("log meta redaction reaches the Datadog intake body", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("redacts sensitive meta keys and secret-shaped values before shipping", async () => {
    vi.stubEnv("DD_API_KEY", "test-key");
    vi.stubEnv("DD_ENV", "test");

    vi.stubEnv("RELEASE_VERSION", "1.2.3");
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "abc123def456");

    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const log = await importLogWithFetch(fetchMock);

    log.info("user authenticated", {
      apiKey: "sk_live_supersecretvalue",
      userEmail: "jane.doe@example.com",
      note: "logged in via gho_0123456789abcdef0123456789abcdef token",
      inputTokens: 42,
    });
    await log.flush();

    const raw = fetchMock.mock.calls[0][1].body as string;
    expect(raw).not.toContain("sk_live_supersecretvalue");
    expect(raw).not.toContain("jane.doe@example.com");
    expect(raw).not.toContain("gho_0123456789abcdef0123456789abcdef");

    const body = parseFlushedBody<{
      apiKey: string;
      userEmail: string;
      note: string;
      inputTokens: number;
      message: string;
    }>(fetchMock);
    expect(body[0].apiKey).toBe(REDACTED);
    expect(body[0].userEmail).toBe(REDACTED);
    expect(body[0].note).toContain(REDACTED);

    expect(body[0].inputTokens).toBe(42);
    expect(body[0].message).toBe("user authenticated");
  });

  it("keeps a bare-hostname connection-string password out of the intake body (ISS-7086)", async () => {
    vi.stubEnv("DD_API_KEY", "test-key");
    vi.stubEnv("DD_ENV", "test");
    vi.stubEnv("RELEASE_VERSION", "1.2.3");
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "abc123def456");

    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    const log = await importLogWithFetch(fetchMock);

    log.error("redis connect failed", {
      connectionString: "redis://:s3cr3tpw@localhost:6379",
    });
    await log.flush();

    const raw = fetchMock.mock.calls[0][1].body as string;
    expect(raw).not.toContain("s3cr3tpw");

    const body = parseFlushedBody<{ connectionString: string }>(fetchMock);

    expect(body[0].connectionString).toBe(`${REDACTED}localhost:6379`);
  });
});
