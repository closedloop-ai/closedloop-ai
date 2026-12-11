import {
  TokenSourceIdentityAvailability,
  TokenSourceIdentityUnavailableReason,
} from "@repo/api/src/types/token-cost-provenance";
import { afterEach, describe, expect, it } from "vitest";
import { readStorageTokenCountAlias } from "./token-counts";
import type { NormalizedTokenCounts, NormalizedTokenRecord } from "./types";
import type { RawCacheWriteTtl } from "./usage-dedup";
import {
  buildUsageTokenRecord,
  claudeTranscriptEntryUuidScheme,
  foldDedupMap,
  mergeFoldedUsage,
  recordUsageLine,
  type UsageDedupEntry,
  type UsageLineParams,
  validateCacheWriteTtl,
} from "./usage-dedup";

const FIRST_UUID = "00000000-0000-4000-8000-000000000001";
const SECOND_UUID = "00000000-0000-4000-8000-000000000002";

describe("Claude usage source identity", () => {
  it("retains ordered distinct entry UUIDs while preserving grouped usage semantics", () => {
    const map = new Map<string, UsageDedupEntry>();
    recordUsageLine(map, usageLine({ lineUuid: FIRST_UUID }));
    recordUsageLine(
      map,
      usageLine({
        lineUuid: SECOND_UUID,
        timestamp: "2026-08-02T10:00:01.000Z",
        input: 20,
        output: 8,
      })
    );

    const folded = foldDedupMap(map);
    expect(folded.tokensByModel["claude-opus-4-1"]).toEqual({
      input: 20,
      output: 8,
      cacheRead: 2,
      cacheWrite: 3,
      cacheWriteTtl: { fiveM: 1, oneH: 2 },
    });
    expect(folded.tokenSeries).toEqual([
      expect.objectContaining({
        timestamp: "2026-08-02T10:00:00.000Z",
        input: 20,
        output: 8,
        cacheWriteTtl: { fiveM: 1, oneH: 2 },
        subagentId: "agent-a",
        sourceIdentity: {
          availability: TokenSourceIdentityAvailability.Available,
          scheme: claudeTranscriptEntryUuidScheme,
          sourceRecordIds: [FIRST_UUID, SECOND_UUID],
        },
      }),
    ]);
  });

  it("treats an exact UUID replay as idempotent instead of changing the record", () => {
    const map = new Map<string, UsageDedupEntry>();
    recordUsageLine(map, usageLine({ lineUuid: FIRST_UUID }));
    recordUsageLine(map, usageLine({ lineUuid: FIRST_UUID }));

    expect(foldDedupMap(map).tokenSeries).toEqual([
      expect.objectContaining({
        timestamp: "2026-08-02T10:00:00.000Z",
        input: 10,
        output: 5,
        sourceIdentity: expect.objectContaining({
          sourceRecordIds: [FIRST_UUID],
        }),
      }),
    ]);
  });

  it.each([
    [undefined, TokenSourceIdentityUnavailableReason.MissingSourceRecordId],
    [null, TokenSourceIdentityUnavailableReason.Malformed],
    ["", TokenSourceIdentityUnavailableReason.Malformed],
    ["not-a-uuid", TokenSourceIdentityUnavailableReason.Malformed],
  ])("degrades %j identity without dropping usage", (lineUuid, reason) => {
    const map = new Map<string, UsageDedupEntry>();
    recordUsageLine(map, usageLine({ lineUuid }));

    expect(foldDedupMap(map).tokenSeries).toEqual([
      expect.objectContaining({
        input: 10,
        sourceIdentity: {
          availability: TokenSourceIdentityAvailability.Unavailable,
          reason,
        },
      }),
    ]);
  });

  it("degrades an over-limit identity collection without losing the grouped record", () => {
    const map = new Map<string, UsageDedupEntry>();
    for (let index = 1; index <= 65; index += 1) {
      recordUsageLine(
        map,
        usageLine({
          lineUuid: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          input: index,
        })
      );
    }

    expect(foldDedupMap(map).tokenSeries).toEqual([
      expect.objectContaining({
        input: 65,
        sourceIdentity: {
          availability: TokenSourceIdentityAvailability.Unavailable,
          reason: TokenSourceIdentityUnavailableReason.Malformed,
        },
      }),
    ]);

    recordUsageLine(
      map,
      usageLine({
        lineUuid: "00000000-0000-4000-8000-000000000065",
        input: 66,
      })
    );
    expect(foldDedupMap(map).tokenSeries[0]?.input).toBe(65);
  });

  it("bounds long over-cap replay state while keeping recent redelivery idempotent", () => {
    const map = new Map<string, UsageDedupEntry>();
    for (let index = 1; index <= 4096; index += 1) {
      recordUsageLine(
        map,
        usageLine({
          lineUuid: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
          input: index,
        })
      );
    }

    const entry = map.get("message-1|request-1");
    expect(entry?.sourceRecordIds).toHaveLength(64);
    recordUsageLine(
      map,
      usageLine({
        lineUuid: "00000000-0000-4000-8000-000000004050",
        input: 7777,
      })
    );
    expect(foldDedupMap(map).tokenSeries[0]?.input).toBe(4096);
    expect(entry?.overflowReplaySourceRecordIds.size).toBe(64);
    recordUsageLine(
      map,
      usageLine({
        lineUuid: "00000000-0000-4000-8000-000000004096",
        input: 9999,
      })
    );
    expect(foldDedupMap(map).tokenSeries[0]?.input).toBe(4096);
    recordUsageLine(
      map,
      usageLine({
        lineUuid: "00000000-0000-4000-8000-000000000001",
        input: 8888,
      })
    );
    expect(foldDedupMap(map).tokenSeries[0]?.input).toBe(4096);
  });

  it("keeps equal usage groups distinguishable by their source evidence", () => {
    const first = new Map<string, UsageDedupEntry>();
    const second = new Map<string, UsageDedupEntry>();
    recordUsageLine(first, usageLine({ lineUuid: FIRST_UUID }));
    recordUsageLine(second, usageLine({ lineUuid: SECOND_UUID }));

    expect(foldDedupMap(first).tokenSeries[0]?.sourceIdentity).not.toEqual(
      foldDedupMap(second).tokenSeries[0]?.sourceIdentity
    );
  });
});

function usageLine(
  overrides: Partial<UsageLineParams> & Pick<UsageLineParams, "lineUuid">
): UsageLineParams {
  return {
    messageId: "message-1",
    requestId: "request-1",
    timestamp: "2026-08-02T10:00:00.000Z",
    model: "claude-opus-4-1",
    input: 10,
    output: 5,
    cacheRead: 2,
    cacheWrite: 3,
    cacheWriteTtlRaw: { fiveM: 1, oneH: 2 },
    subagentId: "agent-a",
    ...overrides,
  };
}

const THIRD_UUID = "00000000-0000-4000-8000-000000000003";

describe("buildUsageTokenRecord", () => {
  it("returns null when firstTs is empty (no timestamp anchor)", () => {
    const entry: UsageDedupEntry = {
      model: "claude-opus-4-1",
      input: 10,
      output: 5,
      cacheRead: 0,
      cacheWrite: 0,
      firstTs: "",
      sourceRecordIds: [],
      overflowReplaySourceRecordIds: new Set(),
      sourceIdentityUnavailableReason:
        TokenSourceIdentityUnavailableReason.MissingSourceRecordId,
    };
    expect(buildUsageTokenRecord(entry)).toBeNull();
  });
});

describe("foldDedupMap without TTL", () => {
  it("accumulates model totals without cacheWriteTtl when raw breakdown is absent", () => {
    const map = new Map<string, UsageDedupEntry>();
    recordUsageLine(
      map,
      usageLine({ lineUuid: FIRST_UUID, cacheWriteTtlRaw: undefined })
    );
    const folded = foldDedupMap(map);
    expect(folded.tokensByModel["claude-opus-4-1"]).toEqual({
      input: 10,
      output: 5,
      cacheRead: 2,
      cacheWrite: 3,
    });
    expect("cacheWriteTtl" in folded.tokensByModel["claude-opus-4-1"]!).toBe(
      false
    );
  });
});

describe("recordUsageLine — second-occurrence identity degradation paths", () => {
  it("downgrades to Malformed when a non-undefined invalid lineUuid arrives on an existing entry", () => {
    const map = new Map<string, UsageDedupEntry>();
    recordUsageLine(map, usageLine({ lineUuid: FIRST_UUID }));
    recordUsageLine(map, usageLine({ lineUuid: null }));
    expect(foldDedupMap(map).tokenSeries).toEqual([
      expect.objectContaining({
        sourceIdentity: {
          availability: TokenSourceIdentityAvailability.Unavailable,
          reason: TokenSourceIdentityUnavailableReason.Malformed,
        },
      }),
    ]);
  });

  it("downgrades to MissingSourceRecordId when undefined lineUuid arrives on an entry with no prior reason", () => {
    const map = new Map<string, UsageDedupEntry>();
    recordUsageLine(map, usageLine({ lineUuid: FIRST_UUID }));
    recordUsageLine(map, usageLine({ lineUuid: undefined }));
    expect(foldDedupMap(map).tokenSeries).toEqual([
      expect.objectContaining({
        sourceIdentity: {
          availability: TokenSourceIdentityAvailability.Unavailable,
          reason: TokenSourceIdentityUnavailableReason.MissingSourceRecordId,
        },
      }),
    ]);
  });
});

describe("recordSubagentAttribution — parent-beats-subagent precedence", () => {
  it("is a no-op when a subagent line arrives after the parent already cleared the attribution", () => {
    const map = new Map<string, UsageDedupEntry>();
    recordUsageLine(
      map,
      usageLine({ lineUuid: FIRST_UUID, subagentId: "agent-a" })
    );
    recordUsageLine(
      map,
      usageLine({ lineUuid: SECOND_UUID, subagentId: undefined })
    );
    recordUsageLine(
      map,
      usageLine({ lineUuid: THIRD_UUID, subagentId: "agent-b" })
    );
    expect(foldDedupMap(map).tokenSeries).toEqual([
      expect.objectContaining({ input: 10 }),
    ]);
    const series = foldDedupMap(map).tokenSeries[0];
    expect("subagentId" in (series ?? {})).toBe(false);
  });
});

describe("mergeFoldedUsage", () => {
  it("initializes a new model entry when target lacks it, and accumulates with cacheWriteTtl", () => {
    const target: {
      tokensByModel: Record<string, NormalizedTokenCounts>;
      tokenSeries: NormalizedTokenRecord[];
    } = { tokensByModel: {}, tokenSeries: [] };
    const source = {
      tokensByModel: {
        "claude-opus-4-1": {
          input: 100,
          output: 50,
          cacheRead: 10,
          cacheWrite: 20,
          cacheWriteTtl: { fiveM: 5, oneH: 15 },
        },
      },
      tokenSeries: [],
    };
    mergeFoldedUsage(target, source);
    expect(target.tokensByModel["claude-opus-4-1"]).toEqual({
      input: 100,
      output: 50,
      cacheRead: 10,
      cacheWrite: 20,
      cacheWriteTtl: { fiveM: 5, oneH: 15 },
    });
  });

  it("accumulates into an existing model entry without cacheWriteTtl in source", () => {
    const target = {
      tokensByModel: {
        "claude-opus-4-1": {
          input: 50,
          output: 25,
          cacheRead: 5,
          cacheWrite: 10,
        },
      },
      tokenSeries: [],
    };
    const source = {
      tokensByModel: {
        "claude-opus-4-1": {
          input: 30,
          output: 10,
          cacheRead: 3,
          cacheWrite: 7,
        },
      },
      tokenSeries: [],
    };
    mergeFoldedUsage(target, source);
    expect(target.tokensByModel["claude-opus-4-1"]).toEqual({
      input: 80,
      output: 35,
      cacheRead: 8,
      cacheWrite: 17,
    });
  });
});

describe("validateCacheWriteTtl — each rejection reason", () => {
  const OK = { fiveM: 3, oneH: 4 };

  it("accepts a well-formed split within the cacheWrite budget", () => {
    expect(validateCacheWriteTtl(OK, 10)).toEqual({ fiveM: 3, oneH: 4 });
  });

  it("accepts a genuinely-reported {0,0}", () => {
    expect(validateCacheWriteTtl({ fiveM: 0, oneH: 0 }, 10)).toEqual({
      fiveM: 0,
      oneH: 0,
    });
  });

  it("returns undefined when there is no raw split at all", () => {
    expect(validateCacheWriteTtl(undefined, 10)).toBeUndefined();
  });

  it("rejects the WHOLE split on a non-integer member", () => {
    expect(validateCacheWriteTtl({ fiveM: 3.5, oneH: 4 }, 10)).toBeUndefined();
    expect(validateCacheWriteTtl({ fiveM: 3, oneH: 4.5 }, 10)).toBeUndefined();
  });

  it("rejects the WHOLE split on a negative member", () => {
    expect(validateCacheWriteTtl({ fiveM: -1, oneH: 4 }, 10)).toBeUndefined();
    expect(validateCacheWriteTtl({ fiveM: 3, oneH: -1 }, 10)).toBeUndefined();
  });

  it("rejects the WHOLE split on a non-numeric member", () => {
    expect(
      validateCacheWriteTtl(
        { fiveM: "3", oneH: 4 } as unknown as RawCacheWriteTtl,
        10
      )
    ).toBeUndefined();
    expect(
      validateCacheWriteTtl(
        { fiveM: 3, oneH: null } as unknown as RawCacheWriteTtl,
        10
      )
    ).toBeUndefined();
  });

  it("rejects a non-finite member, which is a number but not an integer", () => {
    expect(
      validateCacheWriteTtl({ fiveM: Number.POSITIVE_INFINITY, oneH: 0 }, 10)
    ).toBeUndefined();
    expect(
      validateCacheWriteTtl({ fiveM: 0, oneH: Number.NaN }, 10)
    ).toBeUndefined();
  });

  it("rejects a split whose members sum ABOVE cacheWrite", () => {
    expect(validateCacheWriteTtl({ fiveM: 6, oneH: 5 }, 10)).toBeUndefined();
  });

  it("accepts a split that sums EXACTLY to cacheWrite", () => {
    expect(validateCacheWriteTtl({ fiveM: 6, oneH: 4 }, 10)).toEqual({
      fiveM: 6,
      oneH: 4,
    });
  });

  it("accepts a split that sums BELOW cacheWrite", () => {
    expect(validateCacheWriteTtl({ fiveM: 1, oneH: 1 }, 10)).toEqual({
      fiveM: 1,
      oneH: 1,
    });
  });
});

describe("recordUsageLine — an empty lineUuid is absent, not a key", () => {
  function noMessageIdLine(
    lineUuid: unknown,
    timestamp: string
  ): UsageLineParams {
    return usageLine({ lineUuid, messageId: null, requestId: null, timestamp });
  }

  it("keeps two empty-uuid lines APART, on their timestamps", () => {
    const map = new Map<string, UsageDedupEntry>();
    recordUsageLine(map, noMessageIdLine("", "2026-08-02T10:00:00.000Z"));
    recordUsageLine(map, noMessageIdLine("", "2026-08-02T10:00:01.000Z"));
    expect(map.size).toBe(2);
  });

  it("keeps two non-string-uuid lines apart the same way", () => {
    const map = new Map<string, UsageDedupEntry>();
    recordUsageLine(map, noMessageIdLine(42, "2026-08-02T10:00:00.000Z"));
    recordUsageLine(map, noMessageIdLine(42, "2026-08-02T10:00:01.000Z"));
    expect(map.size).toBe(2);
  });

  it("still uses a REAL uuid as the key, collapsing a replay of the same line", () => {
    const map = new Map<string, UsageDedupEntry>();
    recordUsageLine(
      map,
      noMessageIdLine(FIRST_UUID, "2026-08-02T10:00:00.000Z")
    );
    recordUsageLine(
      map,
      noMessageIdLine(FIRST_UUID, "2026-08-02T10:00:09.000Z")
    );
    expect(map.size).toBe(1);
  });

  it("distinguishes two different real uuids at the same timestamp", () => {
    const map = new Map<string, UsageDedupEntry>();
    recordUsageLine(
      map,
      noMessageIdLine(FIRST_UUID, "2026-08-02T10:00:00.000Z")
    );
    recordUsageLine(
      map,
      noMessageIdLine(SECOND_UUID, "2026-08-02T10:00:00.000Z")
    );
    expect(map.size).toBe(2);
  });
});

describe("unreadable timestamps keep their dedup identity (ISS-6738)", () => {
  it("does not collapse two id-less lines whose stamps are both unreadable", () => {
    const map = new Map<string, UsageDedupEntry>();
    recordUsageLine(
      map,
      usageLine({
        lineUuid: null,
        messageId: null,
        requestId: null,
        timestamp: "",
        rawTimestamp: "not-a-date",
        input: 10,
        output: 5,
      })
    );
    recordUsageLine(
      map,
      usageLine({
        lineUuid: null,
        messageId: null,
        requestId: null,
        timestamp: "",
        rawTimestamp: "also-not-a-date",
        input: 20,
        output: 8,
      })
    );

    expect(map.size).toBe(2);
    const folded = foldDedupMap(map);
    expect(folded.tokensByModel["claude-opus-4-1"].input).toBe(30);
    expect(folded.tokensByModel["claude-opus-4-1"].output).toBe(13);
  });

  it("still collapses when the raw stamp itself carries no identity", () => {
    // The fallback is not a licence to invent identity: a raw value that is
    const map = new Map<string, UsageDedupEntry>();
    for (const raw of [null, undefined]) {
      recordUsageLine(
        map,
        usageLine({
          lineUuid: null,
          messageId: null,
          requestId: null,
          timestamp: "",
          rawTimestamp: raw,
        })
      );
    }
    expect(map.size).toBe(1);
  });
});

const POLLUTABLE_COUNT_KEYS = [
  "input",
  "output",
  "cacheRead",
  "cacheWrite",
  "cacheWriteTtl",
] as const;

const PROTO_MODEL = "__proto__";

const POLLUTION_OWNERS: readonly object[] = [
  Object.prototype,
  Object,
  Object.prototype.toString,
  Object.prototype.valueOf,
];

function pollutedKeys(): string[] {
  return POLLUTION_OWNERS.flatMap((owner) =>
    POLLUTABLE_COUNT_KEYS.filter((key) => Object.hasOwn(owner, key))
  );
}

describe("ISS-8235 — a model name that collides with Object.prototype", () => {
  afterEach(() => {
    for (const owner of POLLUTION_OWNERS) {
      for (const key of POLLUTABLE_COUNT_KEYS) {
        Reflect.deleteProperty(owner, key);
      }
    }
  });

  it.each(["__proto__", "constructor", "toString", "valueOf"])(
    "folds a model named %s into an own key, polluting no shared object",
    (model) => {
      const map = new Map<string, UsageDedupEntry>();
      recordUsageLine(map, usageLine({ lineUuid: FIRST_UUID, model }));

      const folded = foldDedupMap(map);

      expect(Object.hasOwn(folded.tokensByModel, model)).toBe(true);
      expect(folded.tokensByModel[model]).toEqual({
        input: 10,
        output: 5,
        cacheRead: 2,
        cacheWrite: 3,
        cacheWriteTtl: { fiveM: 1, oneH: 2 },
      });
      expect(pollutedKeys()).toEqual([]);
    }
  );

  it("conserves the token total across poisoned and normal model names", () => {
    const map = new Map<string, UsageDedupEntry>();
    const models = ["__proto__", "constructor", "claude-opus-4-1"];
    models.forEach((model, index) => {
      recordUsageLine(
        map,
        usageLine({
          lineUuid: `00000000-0000-4000-8000-00000000001${index}`,
          messageId: `message-${index}`,
          model,
          input: 100 * (index + 1),
        })
      );
    });

    const folded = foldDedupMap(map);

    const emitted = Object.values(folded.tokensByModel).reduce(
      (sum, counts) => sum + counts.input,
      0
    );
    expect(emitted).toBe(
      [...map.values()].reduce((sum, entry) => sum + entry.input, 0)
    );
    expect(emitted).toBe(600);
  });

  it("leaves a normal model name byte-identical and normally prototyped", () => {
    const map = new Map<string, UsageDedupEntry>();
    recordUsageLine(map, usageLine({ lineUuid: FIRST_UUID }));

    const folded = foldDedupMap(map);

    expect(JSON.stringify(folded.tokensByModel)).toBe(
      '{"claude-opus-4-1":{"input":10,"output":5,"cacheRead":2,"cacheWrite":3,"cacheWriteTtl":{"fiveM":1,"oneH":2}}}'
    );
    expect(Object.getPrototypeOf(folded.tokensByModel)).toBe(Object.prototype);
    expect(Object.hasOwn(folded.tokensByModel, "claude-opus-4-1")).toBe(true);
  });

  it("keeps readStorageTokenCountAlias honest for an unrelated record", () => {
    const map = new Map<string, UsageDedupEntry>();
    recordUsageLine(
      map,
      usageLine({ lineUuid: FIRST_UUID, model: PROTO_MODEL, input: 100 })
    );

    foldDedupMap(map);

    expect(readStorageTokenCountAlias({}, "unrelated.input", ["input"])).toBe(
      0
    );
  });

  it.each(["__proto__", "constructor", "toString", "valueOf"])(
    "merges a model named %s into a caller-owned target without polluting",
    (model) => {
      const target: {
        tokensByModel: Record<string, NormalizedTokenCounts>;
        tokenSeries: NormalizedTokenRecord[];
      } = { tokensByModel: {}, tokenSeries: [] };
      const map = new Map<string, UsageDedupEntry>();
      recordUsageLine(map, usageLine({ lineUuid: FIRST_UUID, model }));

      mergeFoldedUsage(target, foldDedupMap(map));

      expect(Object.hasOwn(target.tokensByModel, model)).toBe(true);
      expect(target.tokensByModel[model].input).toBe(10);
      expect(pollutedKeys()).toEqual([]);
      expect(Object.getPrototypeOf(target.tokensByModel)).toBe(
        Object.prototype
      );
    }
  );

  it("accumulates a poisoned model across repeated merges", () => {
    const target: {
      tokensByModel: Record<string, NormalizedTokenCounts>;
      tokenSeries: NormalizedTokenRecord[];
    } = { tokensByModel: {}, tokenSeries: [] };
    const foldOne = () => {
      const map = new Map<string, UsageDedupEntry>();
      recordUsageLine(
        map,
        usageLine({ lineUuid: FIRST_UUID, model: PROTO_MODEL })
      );
      return foldDedupMap(map);
    };

    mergeFoldedUsage(target, foldOne());
    mergeFoldedUsage(target, foldOne());

    expect(target.tokensByModel[PROTO_MODEL].input).toBe(20);
    expect(pollutedKeys()).toEqual([]);
  });
});
