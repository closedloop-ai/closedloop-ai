import {
  RANGE_TO_PERIOD,
  RUM_VIEW_RANGE_UNTAGGED,
  type RumViewRange,
  rumPeriodForRange,
} from "@repo/app/insights/lib/dashboard-range";
import { DateRange } from "@repo/app/shared/lib/format-utils";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const setViewContextProperty = vi.fn();

vi.mock("@datadog/browser-rum", () => ({
  datadogRum: { setViewContextProperty },
}));

afterEach(() => {
  setViewContextProperty.mockReset();
  vi.resetModules();
});

function loadViewRange() {
  return import("@/lib/datadog-rum/view-range");
}

async function renderHarness(period: RumViewRange | null) {
  const { useRumViewRange } = await loadViewRange();

  function Harness({ period: current }: { period: RumViewRange | null }) {
    useRumViewRange(current);
    return null;
  }

  const view = render(<Harness period={period} />);
  return {
    setPeriod: (next: RumViewRange | null) =>
      view.rerender(<Harness period={next} />),
  };
}

describe("useRumViewRange", () => {
  it("rewrites the attribute when the selected range changes", async () => {
    const { setPeriod } = await renderHarness("7");

    setPeriod("90");

    expect(setViewContextProperty.mock.calls).toEqual([
      ["range_days", "7"],
      ["range_days", "90"],
    ]);
  });

  it("reports the range bucket and carries nothing else", async () => {
    await renderHarness("90");

    expect(setViewContextProperty).toHaveBeenCalledTimes(1);
    expect(setViewContextProperty.mock.calls[0]).toEqual(["range_days", "90"]);
    expect(setViewContextProperty.mock.calls[0]).toHaveLength(2);
  });

  it("is closed to the four bucket labels", () => {
    expect([
      RANGE_TO_PERIOD["7d"],
      RANGE_TO_PERIOD["30d"],
      RANGE_TO_PERIOD["90d"],
      RANGE_TO_PERIOD.all,
    ]).toEqual(["7", "30", "90", "all"]);
  });

  it("clears the attribute when the range leaves the taggable set", async () => {
    const { setPeriod } = await renderHarness(RANGE_TO_PERIOD["7d"]);

    setPeriod(rumPeriodForRange(DateRange.Last60Days));

    expect(setViewContextProperty.mock.calls).toEqual([
      ["range_days", "7"],
      ["range_days", undefined],
    ]);
  });

  it("leaves the view untouched while the window is not known yet", async () => {
    const { setPeriod } = await renderHarness(null);

    expect(setViewContextProperty).not.toHaveBeenCalled();

    setPeriod(RANGE_TO_PERIOD["30d"]);

    expect(setViewContextProperty.mock.calls).toEqual([["range_days", "30"]]);
  });

  it("marks 60d untagged and every taggable range by its bucket", () => {
    expect(rumPeriodForRange(DateRange.Last60Days)).toBe(
      RUM_VIEW_RANGE_UNTAGGED
    );
    expect([
      rumPeriodForRange(DateRange.Last7Days),
      rumPeriodForRange(DateRange.Last30Days),
      rumPeriodForRange(DateRange.Last90Days),
      rumPeriodForRange(DateRange.AllTime),
    ]).toEqual(["7", "30", "90", "all"]);
  });

  it("does not surface an SDK failure to the rendering page", async () => {
    setViewContextProperty.mockImplementation(() => {
      throw new Error("rum not started");
    });

    await expect(renderHarness("7")).resolves.toBeDefined();
  });
});
