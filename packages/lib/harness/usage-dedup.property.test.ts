import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { toIso } from "./parser-utils";
import { validateCacheWriteTtl } from "./usage-dedup";

const validMember = fc.integer({ min: 0, max: 2 ** 31 });

const producedCacheWrite = fc.maxSafeNat();

describe("validateCacheWriteTtl — properties", () => {
  it("accepts any well-formed split that fits the budget, unchanged", () => {
    fc.assert(
      fc.property(validMember, validMember, (fiveM, oneH) => {
        const cacheWrite = fiveM + oneH;
        expect(validateCacheWriteTtl({ fiveM, oneH }, cacheWrite)).toEqual({
          fiveM,
          oneH,
        });
      })
    );
  });

  it("never returns a PARTIAL split — the result is whole or absent", () => {
    fc.assert(
      fc.property(
        fc.anything(),
        fc.anything(),
        fc.integer({ min: 0, max: 2 ** 31 }),
        (fiveM, oneH, cacheWrite) => {
          const result = validateCacheWriteTtl(
            { fiveM, oneH } as never,
            cacheWrite
          );
          if (result === undefined) {
            return;
          }
          expect(result.fiveM).toBe(fiveM);
          expect(result.oneH).toBe(oneH);
        }
      )
    );
  });

  it("rejects any split whose members exceed the budget", () => {
    fc.assert(
      fc.property(
        validMember,
        validMember,
        fc.integer({ min: 1, max: 1000 }),
        (fiveM, oneH, overshoot) => {
          const cacheWrite = fiveM + oneH - overshoot;
          fc.pre(cacheWrite >= 0);
          expect(
            validateCacheWriteTtl({ fiveM, oneH }, cacheWrite)
          ).toBeUndefined();
        }
      )
    );
  });

  it("rejects any member that is not a non-negative integer", () => {
    fc.assert(
      fc.property(fc.anything(), validMember, (bad, good) => {
        fc.pre(!(typeof bad === "number" && Number.isInteger(bad) && bad >= 0));
        expect(
          validateCacheWriteTtl({ fiveM: bad, oneH: good } as never, 2 ** 31)
        ).toBeUndefined();
        expect(
          validateCacheWriteTtl({ fiveM: good, oneH: bad } as never, 2 ** 31)
        ).toBeUndefined();
      })
    );
  });

  it("is total across every shape its producer can emit", () => {
    fc.assert(
      fc.property(
        fc.option(fc.record({ fiveM: fc.anything(), oneH: fc.anything() }), {
          nil: undefined,
        }),
        producedCacheWrite,
        (raw, cacheWrite) => {
          expect(() => validateCacheWriteTtl(raw, cacheWrite)).not.toThrow();
        }
      )
    );
  });
});

const MAX_DATE_MS = 8_640_000_000_000_000;

const representableEpoch = fc.integer({
  min: -MAX_DATE_MS,
  max: MAX_DATE_MS,
});

describe("toIso — properties", () => {
  it("is total — no input throws", () => {
    fc.assert(
      fc.property(fc.anything(), (value) => {
        expect(() => toIso(value)).not.toThrow();
      })
    );
  });

  it("returns a string or null, never undefined", () => {
    fc.assert(
      fc.property(fc.anything(), (value) => {
        const result = toIso(value);
        expect(result === null || typeof result === "string").toBe(true);
      })
    );
  });

  it("never emits an empty string as a timestamp", () => {
    fc.assert(
      fc.property(fc.anything(), (value) => {
        expect(toIso(value)).not.toBe("");
      })
    );
  });

  it("normalises every representable epoch to a parseable ISO stamp", () => {
    fc.assert(
      fc.property(representableEpoch, (epoch) => {
        const result = toIso(epoch);
        expect(result).not.toBeNull();
        expect(Number.isNaN(Date.parse(result ?? ""))).toBe(false);
      })
    );
  });
});
