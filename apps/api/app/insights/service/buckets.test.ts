import { describe, expect, it } from "vitest";
import { bucketByLabelCounts } from "@/app/insights/service/buckets";

const TIED_ASCENDING = [
  { label: "Bash", value: 1 },
  { label: "Glob", value: 1 },
  { label: "Read", value: 1 },
];

const TIED_DESCENDING = [
  { label: "Read", value: 1 },
  { label: "Glob", value: 1 },
  { label: "Bash", value: 1 },
];

describe("bucketByLabelCounts", () => {
  it("emits the same order for tied counts regardless of insertion order", () => {
    const forward = bucketByLabelCounts(TIED_ASCENDING);
    const reversed = bucketByLabelCounts(TIED_DESCENDING);

    expect(forward).toEqual(reversed);
    expect(forward.map((bucket) => bucket.label)).toEqual([
      "Bash",
      "Glob",
      "Read",
    ]);
  });

  it("keeps descending count as the primary key, so the tie-break never outranks it", () => {
    const buckets = bucketByLabelCounts([
      { label: "Zebra", value: 9 },
      { label: "Alpha", value: 2 },
    ]);

    expect(buckets.map((bucket) => bucket.label)).toEqual(["Zebra", "Alpha"]);
  });

  it("merges labels that collide after transformation before ranking them", () => {
    const buckets = bucketByLabelCounts([
      { label: "In Progress", value: 3 },
      { label: "Unknown", value: 1 },
      { label: "In Progress", value: 2 },
    ]);

    expect(buckets).toEqual([
      { key: "In Progress", label: "In Progress", value: 5 },
      { key: "Unknown", label: "Unknown", value: 1 },
    ]);
  });

  it("returns an empty list for no entries rather than a zero-valued bucket", () => {
    expect(bucketByLabelCounts([])).toEqual([]);
  });
});
