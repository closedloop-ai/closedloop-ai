import { describe, expect, it } from "vitest";
import {
  barLabelsFit,
  estimateBarLabelWidthPx,
  fitBucketBarLabels,
} from "../session-timeline-bar-label-fit";

const DETAIL_RAIL_WIDTH_PX = 720;

const RAIL_GAP_PX = 2;

const REPORTED_LABELS = [
  "$8.55",
  "$15.3",
  "$20.20",
  "$14.4",
  "$7",
  "$24.0",
  "$23.0",
  "$19.3",
  "$17.0",
  "$17.3",
  "$10.0",
  "$17.1",
  "$15.3",
  "$10.7",
  "$12.1",
  "$9.14",
  "$17.8",
  "$13.2",
  "$17.2",
  "$15.2",
  "$14.5",
  "$8.41",
  "$10.9",
  "$11.8",
  "$10.9",
  "$24.5",
  "$20.3",
  "$10.3",
  "$30.9",
  "$20.1",
  "$21.6",
  "$19.4",
  "$13.2",
  "$45.5",
  "$31.6",
  "$26.6",
  "$23.0",
];

function overlappingLabelPairs(
  labels: readonly (string | null)[],
  railWidth: number
): number {
  const cellWidth =
    (railWidth - RAIL_GAP_PX * (labels.length - 1)) / labels.length;
  const boxes: { start: number; end: number }[] = [];
  for (const [index, label] of labels.entries()) {
    if (label == null || label.length === 0) {
      continue;
    }
    const centre = index * (cellWidth + RAIL_GAP_PX) + cellWidth / 2;
    const half = estimateBarLabelWidthPx(label) / 2;
    boxes.push({ start: centre - half, end: centre + half });
  }
  let overlaps = 0;
  for (let index = 1; index < boxes.length; index++) {
    if (boxes[index].start < boxes[index - 1].end) {
      overlaps++;
    }
  }
  return overlaps;
}

describe("barLabelsFit", () => {
  it("rejects the reported 37-column strip at a normal detail width", () => {
    expect(
      barLabelsFit({
        labels: REPORTED_LABELS,
        railWidth: DETAIL_RAIL_WIDTH_PX,
      })
    ).toBe(false);
  });

  it("accepts a short session's strip, so the fix is not just 'always hide'", () => {
    expect(
      barLabelsFit({
        labels: ["$1.02", "$0.44", null, "$2.10", "$0.98", "$1.55"],
        railWidth: DETAIL_RAIL_WIDTH_PX,
      })
    ).toBe(true);
  });

  it("keeps printing at 40 columns when the printed labels are far enough apart", () => {
    const sparse = Array.from({ length: 40 }, (_, index) =>
      index % 5 === 2 ? "$1.02" : null
    );
    expect(
      barLabelsFit({ labels: sparse, railWidth: DETAIL_RAIL_WIDTH_PX })
    ).toBe(true);
  });

  it("rejects 40 dense columns — the cap every long session pins to", () => {
    const dense = Array.from({ length: 40 }, () => "$12.40");
    expect(
      barLabelsFit({ labels: dense, railWidth: DETAIL_RAIL_WIDTH_PX })
    ).toBe(false);
  });

  it("rejects a rail with no width rather than dividing by it", () => {
    expect(barLabelsFit({ labels: ["$1.02", "$2.02"], railWidth: 0 })).toBe(
      false
    );
  });

  it("rejects a non-finite width instead of failing open into a print", () => {
    expect(
      barLabelsFit({
        labels: Array.from({ length: 40 }, () => "$12.40"),
        railWidth: Number.NaN,
      })
    ).toBe(false);
    expect(
      barLabelsFit({ labels: ["$1.02"], railWidth: Number.POSITIVE_INFINITY })
    ).toBe(false);
  });

  it("rejects a lone label wide enough to spill past the rail's own edge", () => {
    const lone = Array.from({ length: 40 }, (_, index) =>
      index === 0 ? "$45.50" : null
    );
    expect(barLabelsFit({ labels: lone, railWidth: 400 })).toBe(false);
    expect(barLabelsFit({ labels: lone, railWidth: 4000 })).toBe(true);
  });

  it("rejects a strip that fits on a wide panel once the panel narrows", () => {
    const labels = Array.from({ length: 20 }, () => "$12.40");
    expect(barLabelsFit({ labels, railWidth: 1400 })).toBe(true);
    expect(barLabelsFit({ labels, railWidth: 360 })).toBe(false);
  });
});

describe("fitBucketBarLabels", () => {
  it("leaves the reported strip with no overlapping labels", () => {
    const fitted = fitBucketBarLabels({
      labels: REPORTED_LABELS,
      railWidth: DETAIL_RAIL_WIDTH_PX,
    });

    expect(
      overlappingLabelPairs(REPORTED_LABELS, DETAIL_RAIL_WIDTH_PX)
    ).toBeGreaterThan(0);
    expect(overlappingLabelPairs(fitted, DETAIL_RAIL_WIDTH_PX)).toBe(0);
  });

  it("keeps one cell per bucket when it blanks them, so the rail holds its height", () => {
    const fitted = fitBucketBarLabels({
      labels: REPORTED_LABELS,
      railWidth: DETAIL_RAIL_WIDTH_PX,
    });
    expect(fitted).toHaveLength(REPORTED_LABELS.length);
    expect(fitted.every((label) => label === null)).toBe(true);
  });

  it("prints a short session's labels verbatim and without overlap", () => {
    const labels = ["$1.02", "$0.44", null, "$2.10", "$0.98", "$1.55"];
    const fitted = fitBucketBarLabels({
      labels,
      railWidth: DETAIL_RAIL_WIDTH_PX,
    });
    expect(fitted).toEqual(labels);
    expect(overlappingLabelPairs(fitted, DETAIL_RAIL_WIDTH_PX)).toBe(0);
  });

  it("keeps the peak alone when the full rail will not fit", () => {
    const fitted = fitBucketBarLabels({
      labels: REPORTED_LABELS,
      peakIndex: 33,
      railWidth: DETAIL_RAIL_WIDTH_PX,
    });

    expect(fitted[33]).toBe("$45.5");
    expect(fitted.filter((label) => label != null)).toHaveLength(1);
    expect(overlappingLabelPairs(fitted, DETAIL_RAIL_WIDTH_PX)).toBe(0);
  });

  it("prints nothing when even the peak alone overhangs the rail", () => {
    const labels = Array.from({ length: 40 }, (_, index) =>
      index === 0 ? "$45.50" : "$8.55"
    );
    expect(
      fitBucketBarLabels({ labels, peakIndex: 0, railWidth: 400 })
    ).toEqual(labels.map(() => null));
  });

  it("falls straight to nothing when no peak is named", () => {
    expect(
      fitBucketBarLabels({
        labels: REPORTED_LABELS,
        railWidth: DETAIL_RAIL_WIDTH_PX,
      }).every((label) => label === null)
    ).toBe(true);
  });

  it("ignores a peak index the rail was never going to print", () => {
    const labels = REPORTED_LABELS.map((label, index) =>
      index === 33 ? null : label
    );
    expect(
      fitBucketBarLabels({
        labels,
        peakIndex: 33,
        railWidth: DETAIL_RAIL_WIDTH_PX,
      }).every((label) => label === null)
    ).toBe(true);
  });

  it("never prints a partial rail beyond the single peak", () => {
    const fitted = fitBucketBarLabels({
      labels: REPORTED_LABELS,
      peakIndex: 33,
      railWidth: DETAIL_RAIL_WIDTH_PX,
    });
    const printed = fitted.filter((label) => label != null);
    expect(
      printed.length <= 1 || printed.length === REPORTED_LABELS.length
    ).toBe(true);
  });
});
