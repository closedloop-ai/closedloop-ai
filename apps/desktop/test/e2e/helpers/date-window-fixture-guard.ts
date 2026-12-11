import { expect } from "@playwright/test";
import {
  DEFAULT_DATE_RANGE,
  getStableUtcDateWindowForRange,
} from "../../../../../packages/app/shared/lib/format-utils";

export function expectFixtureInsideDefaultDateWindow(
  fixtureIso: string,
  fixtureLabel: string
): void {
  const { startDate, endDate } =
    getStableUtcDateWindowForRange(DEFAULT_DATE_RANGE);
  const fixtureMs = Date.parse(fixtureIso);
  const insideWindow =
    startDate !== undefined &&
    endDate !== undefined &&
    Number.isFinite(fixtureMs) &&
    fixtureMs >= Date.parse(startDate) &&
    fixtureMs <= Date.parse(endDate);
  expect(
    insideWindow,
    `${fixtureLabel} (${fixtureIso}) falls outside the default "${DEFAULT_DATE_RANGE}" window (${startDate} – ${endDate}), so the surface filters every seeded row out before this spec's assertions are ever exercised. Keep the fixture relative to Date.now(); a pinned literal ages out and fails every PR from some future UTC midnight onward.`
  ).toBe(true);
}
