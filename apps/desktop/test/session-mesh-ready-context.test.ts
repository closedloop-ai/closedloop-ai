import { describe, expect, it } from "vitest";
import { takeSessionMeshReadyContext } from "../src/main/session-mesh/session-mesh-session-registry.js";

const KEY = "source:claude:s1";
const NOW = 1_000_000;

function cacheWith(ageMs: number) {
  const result = { additionalContext: "roster" };
  const ready = new Map([[KEY, { result, createdAt: NOW - ageMs }]]);
  const lastRoster = new Map([[KEY, "roster"]]);
  const released: object[] = [];
  const take = (wokenTurn: boolean) =>
    takeSessionMeshReadyContext(ready, lastRoster, {
      key: KEY,
      now: NOW,
      wokenTurn,
      release: (dropped) => released.push(dropped),
    });
  return { result, ready, lastRoster, released, take };
}

describe("takeSessionMeshReadyContext (ISS-14143)", () => {
  it("hands a fresh context to the hook once, and keeps its prompts asked", () => {
    const { result, ready, lastRoster, released, take } = cacheWith(1000);

    expect(take(false)).toBe(result);
    expect(take(false)).toEqual({});
    expect(ready.size).toBe(0);
    expect(lastRoster.get(KEY)).toBe("roster");
    expect(released).toEqual([]);
  });

  it("gives a woken turn's first hook nothing, drops the cached context, and releases its prompts to be asked again", () => {
    const { result, ready, lastRoster, released, take } = cacheWith(1000);

    expect(take(true)).toEqual({});
    expect(ready.size).toBe(0);
    expect(lastRoster.has(KEY)).toBe(false);
    expect(released).toEqual([result]);
  });

  it("gives nothing for a context older than a minute, forgets the roster text it was built from, and releases its prompts to be asked again", () => {
    const { result, lastRoster, released, take } = cacheWith(60_000);

    expect(take(false)).toEqual({});
    expect(lastRoster.has(KEY)).toBe(false);
    expect(released).toEqual([result]);
  });
});
