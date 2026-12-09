import { describe, expect, it } from "vitest";
import { redactAnalyticsUrl } from "./redact-analytics-url";

const MARKER = "[redacted]";
const SECRET = "9f3c-csrf-token";
const BASE = "https://app.example.com/settings/integrations/desktop/authorize";

describe("redactAnalyticsUrl", () => {
  it("redacts a percent-encoded spelling of a sensitive key", () => {
    expect(redactAnalyticsUrl(`${BASE}?%73tate=${SECRET}`)).toBe(
      `${BASE}?%73tate=${MARKER}`
    );
  });

  it("agrees with URLSearchParams about which key an encoded spelling is", () => {
    const encoded = `${BASE}?%73tate=${SECRET}`;

    expect(new URL(encoded).searchParams.get("state")).toBe(SECRET);
    expect(
      new URL(`${BASE}?%2573tate=${SECRET}`).searchParams.has("state")
    ).toBe(false);
    expect(redactAnalyticsUrl(`${BASE}?%2573tate=${SECRET}`)).toBe(
      `${BASE}?%2573tate=${SECRET}`
    );
  });

  it("redacts an encoded spelling anywhere in the key, not just the first character", () => {
    expect(redactAnalyticsUrl(`${BASE}?code%5Fchallenge=${SECRET}`)).toBe(
      `${BASE}?code%5Fchallenge=${MARKER}`
    );
  });

  it("decodes a plus as the space URLSearchParams reads it as", () => {
    const url = `${BASE}?sta+te=${SECRET}`;

    expect(new URL(url).searchParams.has("state")).toBe(false);
    expect(redactAnalyticsUrl(url)).toBe(url);
  });

  it("redacts the plainly spelled keys too", () => {
    expect(
      redactAnalyticsUrl(`${BASE}?state=${SECRET}&code_challenge=${SECRET}`)
    ).toBe(`${BASE}?state=${MARKER}&code_challenge=${MARKER}`);
  });

  it("returns an unrelated url byte-identical", () => {
    const url = "https://app.example.com/acme/sessions?status=active&page=2";

    expect(redactAnalyticsUrl(url)).toBe(url);
  });

  it("returns a url with no query byte-identical", () => {
    const url = "https://app.example.com/acme/sessions";

    expect(redactAnalyticsUrl(url)).toBe(url);
  });

  it("emits no marker for a sensitive key carrying an empty value", () => {
    const url = `${BASE}?state=&platform=darwin`;

    expect(redactAnalyticsUrl(url)).toBe(url);
  });

  it("keeps the non-sensitive params, the path and the ordering", () => {
    expect(
      redactAnalyticsUrl(
        `${BASE}?platform=darwin&state=${SECRET}&provider=github&code_challenge_method=S256`
      )
    ).toBe(
      `${BASE}?platform=darwin&state=${MARKER}&provider=github&code_challenge_method=S256`
    );
  });

  it("redacts every occurrence of a repeated sensitive key", () => {
    expect(
      redactAnalyticsUrl(`${BASE}?state=${SECRET}&state=second-${SECRET}`)
    ).toBe(`${BASE}?state=${MARKER}&state=${MARKER}`);
  });

  it("preserves the fragment and does not read it as a query", () => {
    expect(redactAnalyticsUrl(`${BASE}?state=${SECRET}#section?state=x`)).toBe(
      `${BASE}?state=${MARKER}#section?state=x`
    );
  });

  it("leaves a malformed percent escape as written instead of throwing", () => {
    const url = `${BASE}?%zztate=${SECRET}`;

    expect(redactAnalyticsUrl(url)).toBe(url);
  });

  it("keeps a bare flag param with no equals sign beside a redacted key", () => {
    expect(redactAnalyticsUrl(`${BASE}?states&state=${SECRET}`)).toBe(
      `${BASE}?states&state=${MARKER}`
    );
  });

  it("is idempotent, so a second pass adds no second marker", () => {
    const once = redactAnalyticsUrl(`${BASE}?state=${SECRET}&platform=darwin`);

    expect(redactAnalyticsUrl(once)).toBe(once);
  });

  it("redacts the signed-out detour's nested authorize url wholesale", () => {
    const nested = encodeURIComponent(`/x/authorize?state=${SECRET}`);

    expect(
      redactAnalyticsUrl(
        `https://app.example.com/connect/github?redirect_url=${nested}`
      )
    ).toBe(`https://app.example.com/connect/github?redirect_url=${MARKER}`);
  });
});
