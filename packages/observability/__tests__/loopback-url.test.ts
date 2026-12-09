import { describe, expect, it } from "vitest";
import { isLoopbackUrl } from "../loopback-url";

describe("isLoopbackUrl", () => {
  it.each([
    "http://localhost:6060",
    "https://localhost:6060",
    "http://127.0.0.1:6060",
    "http://[::1]:6060",
  ])("accepts %s", (url) => {
    expect(isLoopbackUrl(url)).toBe(true);
  });

  it.each([
    "http://localhost.evil.example",
    "http://127.0.0.1@evil.example",
    "not a url",
    "127.0.0.2",
    "http://127.0.0.2:6060",
    "ftp://localhost:6060",
    "http://user:pass@localhost:6060",
    "http://user@localhost:6060",
  ])("refuses %s", (url) => {
    expect(isLoopbackUrl(url)).toBe(false);
  });
});
