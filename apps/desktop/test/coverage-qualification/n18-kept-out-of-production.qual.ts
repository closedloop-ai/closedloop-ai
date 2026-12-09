import path from "node:path";
import { expect, test } from "@playwright/test";
import { documentStates, runFixture, writeConsumerFixture } from "./launch";
import { allFailures } from "./oracle";
import {
  PRODUCTION_COVERAGE_DIR_ENV,
  qualificationDirs,
} from "./qualification-env";
import { row } from "./rows";

test(
  "N18 a launch outside the qualification directory ignores the knobs",
  row("N18:outside-qualification"),
  async () => {
    expect(process.env[PRODUCTION_COVERAGE_DIR_ENV]).toBeUndefined();
    const outside = path.join(
      path.dirname(qualificationDirs().dir),
      "outside-qualification"
    );
    const result = await runFixture({
      scenario: "basic",
      knobs: { rejectStart: true },
      coverageDir: outside,
    });
    expect(result.recordPath.startsWith(`${outside}${path.sep}`)).toBe(true);
    expect(result.record.status.faultKnobs).toEqual({});
    expect(documentStates(result)).toEqual(["main:0 written"]);
    expect(
      allFailures(result.verdict).filter((f) => !f.startsWith("main:"))
    ).toEqual([]);
    writeConsumerFixture("n18-production-shaped", result, {
      expect: "faultKnobs {}; no fault_knobs_set",
    });
  }
);
