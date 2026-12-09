import { describe, expect, it } from "vitest";
import {
  ArtifactDateField,
  resolveArtifactDateWindow,
} from "../artifact-date-filter.ts";

const FROM = new Date("2026-01-01T00:00:00.000Z");
const TO = new Date("2026-02-01T00:00:00.000Z");

describe("resolveArtifactDateWindow", () => {
  it("assembles a window when all three parts are present", () => {
    expect(
      resolveArtifactDateWindow({
        dateField: ArtifactDateField.UpdatedAt,
        dateFrom: FROM,
        dateTo: TO,
      })
    ).toEqual({ field: ArtifactDateField.UpdatedAt, from: FROM, to: TO });
  });

  it("returns undefined when nothing was sent", () => {
    expect(resolveArtifactDateWindow({})).toBeUndefined();
  });

  it.each([
    ["field", { dateFrom: FROM, dateTo: TO }],
    ["from", { dateField: ArtifactDateField.CreatedAt, dateTo: TO }],
    ["to", { dateField: ArtifactDateField.CreatedAt, dateFrom: FROM }],
  ])("returns undefined when only %s is missing", (_missing, params) => {
    expect(resolveArtifactDateWindow(params)).toBeUndefined();
  });
});
