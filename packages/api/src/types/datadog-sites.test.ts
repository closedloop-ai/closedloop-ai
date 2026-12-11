import { describe, expect, test } from "vitest";
import {
  DatadogSite,
  DEFAULT_DD_SITE,
  isAllowedDatadogSite,
} from "./datadog-sites";

const AUTHORITY_INJECTION_PAYLOADS = [
  "datadoghq.com@attacker.example",
  "datadoghq.com.evil.test",
  "datadoghq.com:8443",
  "datadoghq.com.",
  "evil.test/datadoghq.com",
  "sub.datadoghq.com",
  "DATADOGHQ.COM",
  " datadoghq.com",
  "datadoghq.com ",
] as const;

describe("isAllowedDatadogSite", () => {
  test.each(Object.entries(DatadogSite))(
    "admits the %s intake host",
    (_name, site) => {
      expect(isAllowedDatadogSite(site)).toBe(true);
    }
  );

  test.each(AUTHORITY_INJECTION_PAYLOADS)("rejects %j", (payload) => {
    expect(isAllowedDatadogSite(payload)).toBe(false);
  });

  test("rejects an empty or unrelated site", () => {
    expect(isAllowedDatadogSite("")).toBe(false);
    expect(isAllowedDatadogSite("attacker.example")).toBe(false);
  });
});

describe("DEFAULT_DD_SITE", () => {
  test("is itself an allowed site", () => {
    expect(isAllowedDatadogSite(DEFAULT_DD_SITE)).toBe(true);
  });

  test("is Datadog's US1 default", () => {
    expect(DEFAULT_DD_SITE).toBe(DatadogSite.Us1);
  });
});
