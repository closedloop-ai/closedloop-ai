import { join } from "node:path";
import {
  importsOf,
  parseSourceFileAt,
} from "@repo/app/shared/testing/source-ast";
import { describe, expect, it } from "vitest";

const SLOTS_MODULE_PATH = join(
  import.meta.dirname,
  "..",
  "session-detail-slots.ts"
);

describe("session-detail-slots module edges (ISS-5662)", () => {
  it("declares no module edges at all, so every consumer can load it directly", () => {
    const edges = importsOf(parseSourceFileAt(SLOTS_MODULE_PATH));

    expect(edges.map((edge) => edge.specifier)).toEqual([]);
  });
});
