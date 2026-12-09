import type { ServerResponse } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { jsonResponse, parseRequestUrl } from "../http-io.js";

function makeResponse(): ServerResponse & {
  writeHead: ReturnType<typeof vi.fn>;
  end: ReturnType<typeof vi.fn>;
} {
  return {
    writeHead: vi.fn(),
    end: vi.fn(),
  } as unknown as ServerResponse & {
    writeHead: ReturnType<typeof vi.fn>;
    end: ReturnType<typeof vi.fn>;
  };
}

describe("jsonResponse", () => {
  it("writes the status, JSON content type, and serialized body", () => {
    const res = makeResponse();

    jsonResponse(res, 404, { error: "Not found" });

    expect(res.writeHead).toHaveBeenCalledWith(404, {
      "Content-Type": "application/json",
    });
    expect(res.end).toHaveBeenCalledWith('{"error":"Not found"}');
  });
});

describe("parseRequestUrl", () => {
  it("resolves the path and query against the Host authority", () => {
    const url = parseRequestUrl({
      url: "/health?targetId=abc",
      headers: { host: "relay.internal:3020" },
    });

    expect(url?.pathname).toBe("/health");
    expect(url?.host).toBe("relay.internal:3020");
    expect(url?.searchParams.get("targetId")).toBe("abc");
  });

  it("falls back to localhost when the Host header is absent", () => {
    const url = parseRequestUrl({ url: "/health", headers: {} });

    expect(url?.host).toBe("localhost");
    expect(url?.pathname).toBe("/health");
  });

  it("falls back to / when the request carries no url", () => {
    const url = parseRequestUrl({
      url: undefined,
      headers: { host: "relay.internal" },
    });

    expect(url?.pathname).toBe("/");
  });

  it("accepts a bracketed IPv6 literal with a port", () => {
    const url = parseRequestUrl({
      url: "/health",
      headers: { host: "[::1]:3020" },
    });

    expect(url?.hostname).toBe("[::1]");
    expect(url?.port).toBe("3020");
  });

  it.each([
    ["unclosed IPv6 bracket", "["],
    ["space inside the authority", "a b"],
    ["non-numeric port", "host:abc"],
    ["bare at-sign", "@"],
  ])("returns null rather than throwing — %s", (_label, host) => {
    expect(parseRequestUrl({ url: "/health", headers: { host } })).toBeNull();
  });

  it("treats an empty Host header as malformed, not absent", () => {
    expect(
      parseRequestUrl({ url: "/health", headers: { host: "" } })
    ).toBeNull();
  });
});
