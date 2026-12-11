import { describe, expect, it } from "vitest";
import { boundMessage, renderDiagnosticName } from "./log-safe-text.js";

describe("renderDiagnosticName", () => {
  it("quotes an ordinary name and leaves it otherwise intact", () => {
    expect(renderDiagnosticName("codex_sdk_ts")).toBe('"codex_sdk_ts"');
  });

  it.each([
    ["newline", "\u000A", "\\x0a"],
    ["carriage return", "\u000D", "\\x0d"],
    ["null", "\u0000", "\\x00"],
    ["DEL", "\u007F", "\\x7f"],
    ["C1 control", "\u0085", "\\x85"],
    ["line separator U+2028", "\u2028", "\\u2028"],
    ["paragraph separator U+2029", "\u2029", "\\u2029"],
    ["bidi override U+202E", "\u202E", "\\u202e"],
    ["bidi isolate U+2066", "\u2066", "\\u2066"],
  ])("escapes a %s so it cannot forge a log line", (_label, raw, escaped) => {
    const rendered = renderDiagnosticName(`a${raw}b`);
    expect(rendered).toBe(`"a${escaped}b"`);
  });

  it("escapes the double quote so a name cannot close its own quoting", () => {
    expect(renderDiagnosticName('a"b')).toBe('"a\\x22b"');
  });

  it("truncates past the per-name ceiling and says how much it dropped", () => {
    expect(renderDiagnosticName("z".repeat(130))).toBe(
      `"${"z".repeat(120)}\u2026(+10 chars)"`
    );
  });

  it("leaves a name exactly at the ceiling untruncated", () => {
    expect(renderDiagnosticName("z".repeat(120))).toBe(`"${"z".repeat(120)}"`);
  });

  it("truncates before quoting, so the closing quote survives", () => {
    const rendered = renderDiagnosticName("z".repeat(5000));
    expect(rendered.startsWith('"')).toBe(true);
    expect(rendered.endsWith('"')).toBe(true);
  });

  it("counts the ceiling in ESCAPED characters, not raw ones", () => {
    const rendered = renderDiagnosticName("\u000A".repeat(40));
    expect(rendered).toBe(`"${"\\x0a".repeat(30)}\u2026(+40 chars)"`);
  });
});

describe("boundMessage", () => {
  it("returns a short message unchanged", () => {
    expect(boundMessage('Unknown record types: "x" (1)')).toBe(
      'Unknown record types: "x" (1)'
    );
  });

  it("returns a message exactly at the ceiling unchanged", () => {
    const exact = "y".repeat(2000);
    expect(boundMessage(exact)).toBe(exact);
  });

  it("truncates a longer message and reports the dropped count", () => {
    expect(boundMessage("y".repeat(2050))).toBe(
      `${"y".repeat(2000)}\u2026(+50 chars truncated)`
    );
  });
});
