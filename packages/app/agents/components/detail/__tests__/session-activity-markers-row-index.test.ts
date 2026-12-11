import { createHash } from "node:crypto";
import type {
  AgentSessionDetail,
  SessionMarker,
  SessionThrottle,
  TurnItem,
} from "@repo/api/src/types/agent-session";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { idlessSay } from "../../../lib/__tests__/timeline-row-space-fixtures";
import { createAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import {
  buildActivityMarkers,
  buildLimitDotEvents,
} from "../session-activity-markers";

/*
 * ISS-14846: the marker builders index the transcript once per pass. These
 * tests pin (1) that the output is byte-identical to the per-marker scans it
 * replaced, over a seeded corpus that covers existing rows, missing rows,
 * non-finite and absent rows, clock offsets with and without an origin,
 * absolute and unparseable instants, equal-distance ties, duplicate rows and
 * times, the reach limit and the percent fallback; and (2) that the work is
 * proportional to turns plus markers, not their product.
 */

const ORIGIN_MS = Date.parse("2026-07-09T10:00:00.000Z");

/**
 * SHA-256 of the corpus output, recorded from the per-marker scan
 * implementation on origin/main 7f6eb2b53b before the index replaced it.
 */
const CORPUS_OUTPUT_SHA256 =
  "ce1517bc83f9e3572499979943458fc2f691b93b677b8f0a05ef2e9422801b64";

/**
 * ISS-15012: the zone that digest was recorded in. Marker `t` and limit-dot
 * labels render wall-clock time in the process zone, so the same code hashes
 * to deefd92d… under CI's UTC; rows and percents do not vary by zone.
 */
const RECORDED_TIME_ZONE = "America/Chicago";
const originalTimeZone = process.env.TZ;

beforeAll(() => {
  process.env.TZ = RECORDED_TIME_ZONE;
});

afterAll(() => {
  if (originalTimeZone === undefined) {
    Reflect.deleteProperty(process.env, "TZ");
    return;
  }
  process.env.TZ = originalTimeZone;
});

describe("ISS-14846: transcript row index keeps marker output byte-identical", () => {
  it("matches the pre-index output over a seeded corpus", () => {
    const output = buildCorpus().map(({ session, window }) => ({
      activity: buildActivityMarkers(session, window),
      limits: buildLimitDotEvents(session, window),
    }));
    const digest = createHash("sha256")
      .update(JSON.stringify(output))
      .digest("hex");
    expect(digest).toBe(CORPUS_OUTPUT_SHA256);
  });

  it("does not leak one pass's index into the next session", () => {
    const [first, second] = buildCorpus();
    if (!(first && second)) {
      throw new Error("corpus must hold two sessions");
    }
    const secondAlone = buildActivityMarkers(second.session, second.window);
    buildActivityMarkers(first.session, first.window);
    expect(buildActivityMarkers(second.session, second.window)).toEqual(
      secondAlone
    );
    const updated = {
      ...second.session,
      turnItems: second.session.turnItems?.slice(0, 3),
    };
    expect(
      buildActivityMarkers(updated, second.window).map((m) => m.tl)
    ).not.toEqual(secondAlone.map((m) => m.tl));
  });
});

describe("ISS-14846: marker building reads each transcript row a bounded number of times", () => {
  const TURNS = 10_000;
  const MARKERS = 1000;

  it("re-anchors 1,000 missing-row markers over 10,000 turns in linear row reads", () => {
    const { session, reads } = countedSession(TURNS);
    const markers: SessionMarker[] = Array.from(
      { length: MARKERS },
      (_, index) => ({
        kind: "commit",
        label: `m${index}`,
        t: new Date(ORIGIN_MS + index * 7000 + 1).toISOString(),
        tl: TURNS * 10 + index,
        x: 50,
      })
    );
    const built = buildActivityMarkers({ ...session, markers }, null);
    expect(built).toHaveLength(MARKERS);
    expect(built[0]?.tl).toBe(0);
    // The per-marker scans read `_row` about TURNS x MARKERS (~10^7) times.
    expect(reads.count).toBeLessThan(10 * (TURNS + MARKERS));
  });

  it("resolves throttle limit dots against the same index", () => {
    const { session, reads } = countedSession(TURNS);
    const throttles: SessionThrottle[] = Array.from(
      { length: MARKERS },
      (_, index) => ({
        x0: 10,
        t0: new Date(ORIGIN_MS + index * 3000).toISOString(),
        t1: new Date(ORIGIN_MS + index * 3000 + 60_000).toISOString(),
        durMin: 1,
        tl: index,
      })
    );
    const dots = buildLimitDotEvents({ ...session, throttles }, null);
    expect(dots.length).toBeGreaterThan(0);
    expect(reads.count).toBeLessThan(10 * (TURNS + MARKERS));
  });
});

/** A session whose turn items count every `_row` read. */
function countedSession(turns: number) {
  const reads = { count: 0 };
  const turnItems: TurnItem[] = Array.from({ length: turns }, (_, index) => {
    const item = idlessSay(
      index,
      new Date(ORIGIN_MS + index * 1000).toISOString(),
      0
    );
    const { _row: row, ...rest } = item as TurnItem & { _row: number };
    return Object.defineProperty(rest, "_row", {
      enumerable: true,
      get() {
        reads.count += 1;
        return row;
      },
    }) as TurnItem;
  });
  return {
    session: sessionWith(turnItems, ORIGIN_MS),
    reads,
  };
}

function sessionWith(
  turnItems: TurnItem[],
  startMs: number | undefined
): AgentSessionDetail {
  return {
    ...createAgentSessionDetailFixture(),
    span: { first: "0:00:00", last: "6:00:00", startMs },
    turnItems,
  };
}

/**
 * Deterministic PRNG (Park-Miller) so the corpus, and therefore the digest, is
 * stable.
 */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

function pick<T>(random: () => number, values: readonly T[]): T {
  return values[Math.floor(random() * values.length)] as T;
}

function corpusTurn(random: () => number, index: number): TurnItem {
  // Coarse 10-minute steps with repeats, so equal-distance ties and duplicate
  // instants are common, and some rows sit beyond the reach limit.
  const offsetMs = Math.floor(random() * 40) * 600_000;
  const timestamp = pick(random, [
    new Date(ORIGIN_MS + offsetMs).toISOString(),
    new Date(ORIGIN_MS + offsetMs).toISOString(),
    "not-a-time",
  ]);
  const row = pick(random, [index, index, Math.floor(random() * 8)]);
  if (random() < 0.15) {
    return {
      type: "event",
      _row: row,
      t: timestamp,
      dot: "r",
      tag: "rate_limit",
      text: "limited",
    } as TurnItem;
  }
  const item = idlessSay(row, timestamp, index);
  if (random() < 0.3) {
    const { tMs: _tMs, ...withoutMs } = item as TurnItem & { tMs: number };
    return withoutMs as TurnItem;
  }
  return item;
}

function corpusMarkerTime(random: () => number): string {
  const offsetS = Math.floor(random() * 40) * 300;
  const hours = Math.floor(offsetS / 3600);
  const minutes = Math.floor((offsetS % 3600) / 60);
  const seconds = offsetS % 60;
  const clock = `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
  return pick(random, [
    clock,
    new Date(ORIGIN_MS + offsetS * 1000).toISOString(),
    "garbage",
  ]);
}

function corpusMarker(random: () => number, turns: number): SessionMarker {
  const tl = pick<number | undefined | null>(random, [
    Math.floor(random() * turns),
    turns + 100,
    Number.NaN,
    undefined,
    null,
  ]);
  return {
    kind: pick(random, ["commit", "pr", "fail", "frust", "prompt"] as const),
    label: "marker",
    t: corpusMarkerTime(random),
    tl: tl as number,
    x: Math.floor(random() * 120) - 10,
  };
}

function corpusThrottle(random: () => number): SessionThrottle {
  const t0 = pick(random, [
    new Date(ORIGIN_MS + Math.floor(random() * 40) * 600_000).toISOString(),
    "garbage",
  ]);
  return {
    x0: Math.floor(random() * 100),
    t0,
    t1: t0,
    durMin: 1,
    tl: Math.floor(random() * 20),
  };
}

/**
 * Hand-placed shapes the seeded corpus rarely hits: a marker equidistant from
 * two rows, where the earlier TRANSCRIPT row wins whichever side of the instant
 * it sits on, and a persisted `tl` naming a row that carries no timestamp.
 */
function edgeCases() {
  const at = (row: number, offsetMs: number) =>
    idlessSay(row, new Date(ORIGIN_MS + offsetMs).toISOString(), row);
  const {
    t: _t,
    tMs: _tMs,
    ...untimed
  } = at(5, 0) as TurnItem & {
    t: string;
    tMs: number;
  };
  const missing = (t: string, tl = 99): SessionMarker => ({
    kind: "commit",
    label: "edge",
    t,
    tl,
    x: 40,
  });
  return [
    sessionWith([at(0, 600_000), at(1, 0), at(2, 1_200_000)], ORIGIN_MS),
    sessionWith([at(0, 0), at(1, 600_000)], ORIGIN_MS),
    sessionWith([at(0, 0), untimed as TurnItem, at(1, 600_000)], ORIGIN_MS),
  ].map((session) => ({
    session: {
      ...session,
      markers: [missing("0:05:00"), missing("0:05:00", 5)],
    },
    window: null,
  }));
}

function buildCorpus() {
  return [...seededCorpus(), ...edgeCases()];
}

function seededCorpus() {
  const random = seededRandom(14_846);
  return Array.from({ length: 60 }, (_, index) => {
    const turns = 1 + Math.floor(random() * 30);
    const turnItems = Array.from({ length: turns }, (_, turn) =>
      corpusTurn(random, turn)
    );
    const persisted = index % 3 !== 0;
    const session: AgentSessionDetail = {
      ...sessionWith(
        turnItems,
        pick(random, [ORIGIN_MS, ORIGIN_MS, undefined])
      ),
      ...(persisted
        ? {
            markers: Array.from({ length: 1 + Math.floor(random() * 12) }, () =>
              corpusMarker(random, turns)
            ),
          }
        : {}),
      ...(index % 4 === 0
        ? {
            throttles: Array.from({ length: 3 }, () => corpusThrottle(random)),
          }
        : {}),
    };
    const window = pick(random, [
      null,
      { startMs: ORIGIN_MS, endMs: ORIGIN_MS + 6 * 3_600_000 },
    ]);
    return { session, window };
  });
}
