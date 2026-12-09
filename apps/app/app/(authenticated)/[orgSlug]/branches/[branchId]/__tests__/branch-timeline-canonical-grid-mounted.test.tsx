import {
  BranchTimelineMountHarness,
  CANONICAL_GRID_TIMEZONE,
  LOCAL_HALF_DAY_CLOCK_LABELS,
  makeCanonicalGridBranchDetail,
  selectTwelveHourScale,
  timelineBarClockLabels,
} from "@repo/app/branches/__tests__/branch-timeline-mount-harness";
import { BranchShellView } from "@repo/app/branches/components/branch-shell-view";
import { render } from "@testing-library/react";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.unmock("@repo/navigation/use-navigation");
vi.unmock("@repo/navigation/use-path");
vi.unmock("@repo/navigation/use-route-params");
vi.unmock("@repo/navigation/use-search-params-value");
vi.unmock("@repo/navigation/use-org-path");
vi.unmock("@repo/navigation/link");

const originalTimezone = process.env.TZ;

beforeAll(() => {
  process.env.TZ = CANONICAL_GRID_TIMEZONE;
});

afterAll(() => {
  if (originalTimezone === undefined) {
    Reflect.deleteProperty(process.env, "TZ");
    return;
  }
  process.env.TZ = originalTimezone;
});

describe("web Branch timeline renders the canonical 12h grid", () => {
  it("starts every 12h bar on the viewer's local half-day", async () => {
    const detail = makeCanonicalGridBranchDetail();
    const { container } = render(
      <BranchTimelineMountHarness>
        <BranchShellView
          backHref="/branches"
          branchId={detail.id}
          detail={detail}
          isError={false}
          isLoading={false}
        />
      </BranchTimelineMountHarness>
    );

    await selectTwelveHourScale();
    const clockLabels = timelineBarClockLabels(container);

    expect(clockLabels.length).toBeGreaterThan(1);
    for (const clock of clockLabels) {
      expect(LOCAL_HALF_DAY_CLOCK_LABELS).toContain(clock);
    }
  });
});
