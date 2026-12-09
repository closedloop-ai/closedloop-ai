import { gunzipSync, gzipSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { conservesAttribution } from "./conservation.ts";
import { Collection, TimeSource } from "./constants.ts";
import { undatedResultFixture } from "./fixtures.ts";
import { readCompatibilityFixtures } from "./read-fixtures.ts";
import { attributionResultV1, RequestRowKind } from "./result.ts";
import { roundingFixtures } from "./rounding-fixtures.ts";
import { extentFixture, fixturePartExtent } from "./source-extent-fixtures.ts";

describe("extent and rounding fixture controls", () => {
  it("compares decompressed original bytes across splits and separately reports the incomplete tail", () => {
    const encode = (part: string) => new TextEncoder().encode(part);
    for (const parts of [
      extentFixture.plain,
      extentFixture.split,
      extentFixture.unread,
    ]) {
      const compressed = parts.map((part) =>
        gunzipSync(gzipSync(encode(part)))
      );
      const plain = parts.map(encode);
      expect(compressed.map(fixturePartExtent)).toEqual(
        plain.map(fixturePartExtent)
      );
      expect(
        plain
          .map(fixturePartExtent)
          .reduce((total, part) => total + part.consumedBytes, 0)
      ).toBe(extentFixture.consumedBytes);
    }
    expect(
      extentFixture.unread
        .map(encode)
        .map(fixturePartExtent)
        .reduce((total, part) => total + part.unreadBytes, 0)
    ).toBe(extentFixture.unreadBytes);
    expect(
      extentFixture.completeUnterminated.map(encode).map(fixturePartExtent)[1]
        ?.unreadBytes
    ).toBe(0);
  });

  it("keeps a completely undated result and its unavailable price separate", () => {
    const result = attributionResultV1.parse(undatedResultFixture);
    expect(conservesAttribution(result)).toBe(true);
    const stamps = result.rows.flatMap((row) =>
      row.collection === Collection.RequestPricing &&
      row.payload.kind === RequestRowKind.Request
        ? [row.payload.time]
        : []
    );
    expect(stamps).toEqual([
      {
        effectiveAt: null,
        timeSource: TimeSource.Unknown,
        reason: TimeSource.Unknown,
      },
      {
        effectiveAt: null,
        timeSource: TimeSource.Unknown,
        reason: TimeSource.Unknown,
      },
    ]);
    expect(readCompatibilityFixtures.undated.total.amount).toBeNull();
  });

  it.each([roundingFixtures.oneTinyCharge, roundingFixtures.twoTinyCharges])(
    "derives stored micros and displayed cents independently from an exact control",
    (fixture) => {
      const exact = BigInt(fixture.headlineUsd.replace(".", ""));
      const scale = 10_000_000n;
      expect(fixture.bookedLeafMicros.reduce((a, b) => a + b, 0)).toBe(
        Number((exact * 1_000_000n + scale / 2n) / scale)
      );
      expect(fixture.displayedCents).toBe(
        Number((exact * 100n + scale / 2n) / scale)
      );
    }
  );
  it("apportions the exact rounded day control and keeps explicit tie order", () => {
    const f = roundingFixtures;
    expect(f.twoDays.displayedLeafCents.reduce((a, b) => a + b, 0)).toBe(
      f.twoDays.displayedCents
    );
    expect(f.recipientCentTie.displayedLeafCents).toEqual([1, 0]);
    expect(f.unknownCentTie.displayedLeafCents).toEqual([1, 0]);
    expect(f.dayCentTie.days[0]).toBe("2026-12-04");
    expect(f.dayCentTie.displayedLeafCents).toEqual([1, 0]);
    expect(f.unitTie.units).toEqual([1, 0]);
  });
});
