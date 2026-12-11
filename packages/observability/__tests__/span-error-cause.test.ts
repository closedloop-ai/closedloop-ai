import { SpanTelemetrySchema } from "@closedloop-ai/telemetry-contract/span";
import { describe, expect, it } from "vitest";
import { resolveSpanErrorType } from "../telemetry/span-error-cause";

class PrismaClientKnownRequestError extends Error {
  code = "P2002";
  constructor() {
    super("Unique constraint failed on the fields: (`email`)");
    this.name = "PrismaClientKnownRequestError";
  }
}

describe("resolveSpanErrorType", () => {
  it("names the exception class of a caught error", () => {
    expect(resolveSpanErrorType(new TypeError("boom"))).toBe("TypeError");
  });

  it("widens the class with a stable machine code when the error carries one", () => {
    expect(resolveSpanErrorType(new PrismaClientKnownRequestError())).toBe(
      "PrismaClientKnownRequestError.P2002"
    );
  });

  it.each([
    ["ECONNREFUSED", "connect ECONNREFUSED 10.0.0.4:5432"],
    ["UND_ERR_CONNECT_TIMEOUT", "Connect Timeout Error"],
  ])("keeps the %s transport code", (code, message) => {
    const error = Object.assign(new Error(message), { code });

    expect(resolveSpanErrorType(error)).toBe(`Error.${code}`);
  });

  it("falls back to the constructor name when the error has no own name", () => {
    class DocumentGenerationFailure extends Error {}
    const error = new DocumentGenerationFailure("x");
    Reflect.deleteProperty(error, "name");
    Object.defineProperty(error, "name", { value: "" });

    expect(resolveSpanErrorType(error)).toBe("DocumentGenerationFailure");
  });

  it("names the subclass of a custom error that never assigns its own name", () => {
    class DocumentGenerationFailure extends Error {}

    expect(resolveSpanErrorType(new DocumentGenerationFailure("boom"))).toBe(
      "DocumentGenerationFailure"
    );
  });

  it("keeps an explicitly assigned name over the constructor name", () => {
    class WrappedFailure extends Error {}
    const error = new WrappedFailure("boom");
    error.name = "UpstreamTimeout";

    expect(resolveSpanErrorType(error)).toBe("UpstreamTimeout");
  });

  it("falls back to the inherited name when the constructor is anonymous", () => {
    const error = new (class extends Error {})("boom");

    expect(resolveSpanErrorType(error)).toBe("Error");
  });

  describe("hostile accessors", () => {
    it.each(["name", "constructor", "code"] as const)(
      "survives an error with a throwing %s getter",
      (field) => {
        const error = new Error("boom");
        Object.defineProperty(error, field, {
          configurable: true,
          get() {
            throw new Error(`hostile ${field} getter`);
          },
        });

        expect(() => resolveSpanErrorType(error)).not.toThrow();
        expect(resolveSpanErrorType(error)).toBe("Error");
      }
    );

    it("survives a Proxy whose every trap throws", () => {
      const hostile = new Proxy(new Error("boom"), {
        get() {
          throw new Error("hostile get trap");
        },
        getOwnPropertyDescriptor() {
          throw new Error("hostile getOwnPropertyDescriptor trap");
        },
        has() {
          throw new Error("hostile has trap");
        },
      });

      expect(() => resolveSpanErrorType(hostile)).not.toThrow();
      expect(resolveSpanErrorType(hostile)).toBeUndefined();
    });
  });

  it.each([
    ["prose from a message", "Invalid document id supplied"],
    ["a filesystem path", "/Users/someone/notes/plan.md"],
    ["a query string", "GET /documents?token=abc&q=secret"],
    ["an email address", "owner@example.com"],
    ["a live API key", "sk_live_A1b2C3d4E5f6G7h8"],
    ["a prompt fragment", "Summarize the attached contract for Acme Corp"],
  ])("refuses to name an error whose class is %s", (_name, hostile) => {
    const error = new Error("boom");
    error.name = hostile;

    expect(resolveSpanErrorType(error)).toBeUndefined();
  });

  it("drops a secret-shaped code rather than emitting it redacted", () => {
    const error = Object.assign(new Error("boom"), {
      code: "sk_live_A1b2C3d4E5f6G7h8",
    });

    expect(resolveSpanErrorType(error)).toBeUndefined();
  });

  it.each([
    ["a string", "database exploded"],
    ["null", null],
    ["a number", 500],
    ["a bare object", {}],
  ])("returns nothing for %s, which names no class", (_name, thrown) => {
    expect(resolveSpanErrorType(thrown)).toBeUndefined();
  });

  it("ignores a code that is not code-shaped", () => {
    const error = Object.assign(new Error("boom"), {
      code: "failed while reading /etc/passwd",
    });

    expect(resolveSpanErrorType(error)).toBe("Error");
  });

  it("keeps a code at the 32-character ceiling", () => {
    const error = Object.assign(new Error("boom"), {
      code: "A".repeat(32),
    });

    expect(resolveSpanErrorType(error)).toBe(`Error.${"A".repeat(32)}`);
  });

  it("drops a code past the 32-character ceiling", () => {
    const error = Object.assign(new Error("boom"), {
      code: "A".repeat(33),
    });

    expect(resolveSpanErrorType(error)).toBe("Error");
  });

  it("only ever emits values the span schema accepts", () => {
    for (const thrown of [
      new TypeError("boom"),
      new PrismaClientKnownRequestError(),
      Object.assign(new Error("x"), { code: "ETIMEDOUT" }),
    ]) {
      const errorType = resolveSpanErrorType(thrown);

      expect(errorType).toBeDefined();
      expect(
        SpanTelemetrySchema.shape["error.type"].safeParse(errorType).success
      ).toBe(true);
    }
  });
});
