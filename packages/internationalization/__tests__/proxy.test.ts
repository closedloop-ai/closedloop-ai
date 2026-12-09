import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import languine from "../languine.json" with { type: "json" };

type ResolveLocale = (request: NextRequest) => string;

const captured = vi.hoisted(() => ({
  resolveLocale: undefined as ResolveLocale | undefined,
}));

vi.mock("next-international/middleware", () => ({
  createI18nMiddleware: (options: {
    resolveLocaleFromRequest?: ResolveLocale;
  }) => {
    captured.resolveLocale = options.resolveLocaleFromRequest;
    return () => new Response();
  },
}));

vi.mock("@formatjs/intl-localematcher", () => ({
  match: vi.fn(),
}));

import { match as matchLocale } from "@formatjs/intl-localematcher";
import "../proxy";

function makeRequest(acceptLanguage: string): NextRequest {
  return new NextRequest("http://localhost/", {
    headers: { "accept-language": acceptLanguage },
  });
}

function resolveLocale(request: NextRequest): string {
  if (!captured.resolveLocale) {
    throw new Error("resolveLocaleFromRequest was not captured — mock failed");
  }
  return captured.resolveLocale(request);
}

describe("resolveLocaleFromRequest", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("returns the locale resolved by matchLocale for a normal Accept-Language header", () => {
    vi.mocked(matchLocale).mockReturnValueOnce("es");

    const result = resolveLocale(makeRequest("es,en;q=0.9"));

    expect(result).toBe("es");
    expect(matchLocale).toHaveBeenCalledOnce();
  });

  it("returns the default locale when matchLocale throws a RangeError", () => {
    vi.mocked(matchLocale).mockImplementationOnce(() => {
      throw new RangeError("Incorrect locale information provided");
    });

    const result = resolveLocale(makeRequest("invalid-garbage-*"));

    expect(result).toBe(languine.locale.source);
  });

  it("re-throws non-RangeError exceptions", () => {
    const unexpected = new TypeError("unexpected internal failure");
    vi.mocked(matchLocale).mockImplementationOnce(() => {
      throw unexpected;
    });

    expect(() => resolveLocale(makeRequest("en"))).toThrow(unexpected);
  });
});
