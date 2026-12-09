import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { DiagnosticsWithheldRow } from "../../lib/diagnostics-payload";
import { UNAVAILABLE, WithheldSection } from "../withheld-section";

function withheldRow(
  overrides: Partial<DiagnosticsWithheldRow> = {}
): DiagnosticsWithheldRow {
  return {
    rootRawId: "ses_root",
    sourcePath: "/store/opencode.db",
    withheldCount: 2,
    reason: "token count -5 is not a valid count",
    withheldTokens: 4321,
    withheldCacheTokens: 51_884,
    earliestChildStartedAt: "2026-08-01T00:00:00.000Z",
    latestChildEndedAt: "2026-08-01T05:00:00.000Z",
    windowPartial: false,
    observedAt: "2026-08-06T00:00:00.000Z",
    ...overrides,
  };
}

const TWO_WITHHELD_RE = /2 subagent sessions withheld, 4,321 tokens missing/;
const FIVE_WITHHELD_RE = /5 subagent sessions withheld, 100 tokens missing/;
const NONE_WITHHELD_RE = /No subagent sessions are currently withheld/;
const UNAVAILABLE_RE = /Withheld data unavailable/;
const REGION_NAME_RE = /Withheld OpenCode Subagents/;
const STORE_IS_COMPLETE_RE = /store is complete/i;
const HALF_KNOWN_WINDOW_RE = / to Unknown$/;
const RAW_ISO_RE = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;
const TOKEN_TOTAL_UNAVAILABLE_RE = /token total unavailable/i;
const CACHE_NOTE_RE = /51,884 cache tokens are missing/;
const POSSIBLY_WIDER_RE = /Possibly wider/;
const NOT_SCANNED_RE = /No OpenCode store has reported yet/;
const DOES_NOT_COVER_RE = /does not cover a parent that failed to parse/;
const COVERS_TWO_STORES_RE = /Totals cover 2 stores/;
const ONE_UNSCANNED_RE = /1 of them has not reported a scan/;

const SCANS = [
  { sourcePath: "/store/opencode.db", observedAt: "2026-08-06T00:00:00.000Z" },
];

describe("WithheldSection (ISS-5266)", () => {
  it("states the shortfall as withheld sessions and missing tokens, not as an absence", () => {
    render(<WithheldSection scans={SCANS} withheld={[withheldRow()]} />);

    expect(screen.getByText(TWO_WITHHELD_RE)).toBeDefined();
    expect(screen.getByText("ses_root")).toBeDefined();
    expect(screen.getByText("/store/opencode.db")).toBeDefined();
  });

  it("reports a real zero as complete, distinctly from an unknown", () => {
    render(<WithheldSection scans={SCANS} withheld={[]} />);

    expect(screen.getByText(NONE_WITHHELD_RE)).toBeDefined();
    expect(screen.queryByText(UNAVAILABLE, { exact: false })).toBeNull();
  });

  it("claims only that nothing is withheld, never that every store is complete", () => {
    render(<WithheldSection scans={SCANS} withheld={[]} />);

    expect(screen.queryByText(STORE_IS_COMPLETE_RE)).toBeNull();
  });

  it("reports an absent field as UNKNOWN, never as nothing withheld", () => {
    render(<WithheldSection scans={SCANS} withheld={undefined} />);

    expect(screen.getByText(UNAVAILABLE_RE)).toBeDefined();
    expect(screen.queryByText(NONE_WITHHELD_RE)).toBeNull();
  });

  it("gives the unknown state its own alert, so it is not drawn like the complete state", () => {
    const { container: unknown } = render(
      <WithheldSection scans={SCANS} withheld={undefined} />
    );
    const unknownAlerts = unknown.querySelectorAll('[role="alert"]').length;
    const { container: complete } = render(
      <WithheldSection scans={SCANS} withheld={[]} />
    );
    const completeAlerts = complete.querySelectorAll('[role="alert"]').length;

    expect(unknownAlerts).toBeGreaterThan(0);
    expect(completeAlerts).toBe(0);
  });

  it("renders an untimed subtree's window as Unknown rather than an instant", () => {
    render(
      <WithheldSection
        scans={SCANS}
        withheld={[
          withheldRow({
            earliestChildStartedAt: null,
            latestChildEndedAt: null,
          }),
        ]}
      />
    );

    expect(screen.getByText("Unknown")).toBeDefined();
  });

  it("keeps the known end of a half-known window instead of collapsing it", () => {
    render(
      <WithheldSection
        scans={SCANS}
        withheld={[withheldRow({ latestChildEndedAt: null })]}
      />
    );

    expect(screen.getByText(HALF_KNOWN_WINDOW_RE)).toBeDefined();
  });

  it("renders instants as readable dates, never as raw ISO", () => {
    const { container } = render(
      <WithheldSection scans={SCANS} withheld={[withheldRow()]} />
    );

    expect(RAW_ISO_RE.test(container.textContent ?? "")).toBe(false);
  });

  it("marks a partial window as a lower bound rather than an exact span", () => {
    render(
      <WithheldSection
        scans={SCANS}
        withheld={[withheldRow({ windowPartial: true })]}
      />
    );

    expect(screen.getByText(POSSIBLY_WIDER_RE)).toBeDefined();
  });

  it("states the cache shortfall on its own basis, not folded into the total", () => {
    render(<WithheldSection scans={SCANS} withheld={[withheldRow()]} />);

    expect(screen.getByText(TWO_WITHHELD_RE)).toBeDefined();
    expect(screen.getByText(CACHE_NOTE_RE)).toBeDefined();
  });

  it("renders an unavailable token total as unavailable, never as a zero", () => {
    render(
      <WithheldSection
        scans={SCANS}
        withheld={[
          withheldRow({ withheldTokens: null, withheldCacheTokens: null }),
        ]}
      />
    );

    expect(screen.getByText(TOKEN_TOTAL_UNAVAILABLE_RE)).toBeDefined();
    expect(screen.queryByText("0")).toBeNull();
  });

  it("keeps a whole total unavailable when any subtree's count is unknown", () => {
    render(
      <WithheldSection
        scans={SCANS}
        withheld={[
          withheldRow({ rootRawId: "a", withheldTokens: 10 }),
          withheldRow({ rootRawId: "b", withheldTokens: null }),
        ]}
      />
    );

    expect(screen.getByText(TOKEN_TOTAL_UNAVAILABLE_RE)).toBeDefined();
  });

  it("sums the shortfall across every withheld subtree", () => {
    render(
      <WithheldSection
        scans={SCANS}
        withheld={[
          withheldRow({ rootRawId: "a", withheldCount: 2, withheldTokens: 10 }),
          withheldRow({ rootRawId: "b", withheldCount: 3, withheldTokens: 90 }),
        ]}
      />
    );

    expect(screen.getByText(FIVE_WITHHELD_RE)).toBeDefined();
  });

  it("reports an empty set with NO completed scan as unknown, never as complete", () => {
    render(<WithheldSection scans={[]} withheld={[]} />);

    expect(screen.getByText(NOT_SCANNED_RE)).toBeDefined();
    expect(screen.queryByText(NONE_WITHHELD_RE)).toBeNull();
  });

  it("treats an absent scan list as unknown, like an absent withhold list", () => {
    render(<WithheldSection scans={undefined} withheld={[]} />);

    expect(screen.getByText(UNAVAILABLE_RE)).toBeDefined();
    expect(screen.queryByText(NONE_WITHHELD_RE)).toBeNull();
  });

  it("names what the complete state does NOT cover", () => {
    render(<WithheldSection scans={SCANS} withheld={[]} />);

    expect(screen.getByText(DOES_NOT_COVER_RE)).toBeDefined();
  });

  it("discloses a total's provenance, including a store with no scan behind it", () => {
    render(
      <WithheldSection
        scans={SCANS}
        withheld={[
          withheldRow({ rootRawId: "a" }),
          withheldRow({ rootRawId: "b", sourcePath: "/gone/opencode.db" }),
        ]}
      />
    );

    expect(screen.getByText(COVERS_TWO_STORES_RE)).toBeDefined();
    expect(screen.getByText(ONE_UNSCANNED_RE)).toBeDefined();
  });

  it("names its region so the table is not an anonymous grid", () => {
    render(<WithheldSection scans={SCANS} withheld={[withheldRow()]} />);

    expect(screen.getByRole("region", { name: REGION_NAME_RE })).toBeDefined();
  });
});
