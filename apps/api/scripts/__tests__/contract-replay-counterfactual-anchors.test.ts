import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  COUNTERFACTUALS,
  occurrences,
  REPO_ROOT,
} from "../contract-replay-counterfactual";

describe("contract-replay counterfactual anchors", () => {
  it("names at least the five reproducible incidents", () => {
    expect(COUNTERFACTUALS.length).toBeGreaterThanOrEqual(5);
  });

  it.each(COUNTERFACTUALS.map((entry) => [entry.incident, entry] as const))(
    "%s anchors to exactly one place in its file",
    (_incident, entry) => {
      const source = readFileSync(resolve(REPO_ROOT, entry.file), "utf8");
      expect({
        file: entry.file,
        found: occurrences(source, entry.find),
      }).toEqual({ file: entry.file, found: 1 });
    }
  );

  it.each(COUNTERFACTUALS.map((entry) => [entry.incident, entry] as const))(
    "%s actually changes the source it mutates",
    (_incident, entry) => {
      expect(entry.replace).not.toBe(entry.find);
    }
  );
});
