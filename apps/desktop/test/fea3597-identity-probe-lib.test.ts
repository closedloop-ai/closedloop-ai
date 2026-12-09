import assert from "node:assert/strict";
import { describe, test } from "vitest";
import {
  countAgentOracleEntries,
  deriveHasTokenEvents,
  oldRule,
  RULING_AGENT_COUNTS,
  rulingFlag,
} from "../scripts/fea3597-identity-probe-lib.js";
import {
  callArgumentIdentifiers,
  calledIdentifiers,
  declaredFunctionNames,
  namedImportsFrom,
  parseDesktopScript,
  variableInitializerCallees,
} from "./helpers/entrypoint-wiring.js";

const LIB_MODULE = "./fea3597-identity-probe-lib.js";
const PROBE_ENTRYPOINT = "fea3597-identity-probe.mts";

function metaWith(
  messages: unknown[],
  extra: Record<string, unknown> = {}
): Record<string, unknown> {
  return { messages, ...extra };
}

function message(role: unknown, timestamp: unknown): Record<string, unknown> {
  return { role, timestamp };
}

describe("ISS-5303: oldRule counts an interactive session", () => {
  test("splits human and assistant turns", () => {
    assert.deepEqual(
      oldRule(
        metaWith([
          message("human", "2026-01-01T00:00:00Z"),
          message("assistant", "2026-01-01T00:00:01Z"),
          message("assistant", "2026-01-01T00:00:02Z"),
        ])
      ),
      { human: 1, agent: 2 }
    );
  });

  test("accepts a numeric timestamp as well as a string", () => {
    assert.deepEqual(
      oldRule(metaWith([message("human", 0), message("assistant", 1)])),
      { human: 1, agent: 1 }
    );
  });

  test("an unrecognised entrypoint and permission mode stay interactive", () => {
    assert.deepEqual(
      oldRule(
        metaWith([message("human", "t")], {
          entrypoint: "cli",
          permissionMode: "default",
        })
      ),
      { human: 1, agent: 0 }
    );
  });
});

describe("ISS-5303: oldRule reattributes headless sessions to the agent", () => {
  test("an sdk- entrypoint has no human at the keyboard", () => {
    assert.deepEqual(
      oldRule(
        metaWith([message("human", "t"), message("assistant", "t")], {
          entrypoint: "sdk-py",
        })
      ),
      { human: 0, agent: 2 }
    );
  });

  test("an entrypoint merely containing 'exec' counts too", () => {
    assert.deepEqual(
      oldRule(metaWith([message("human", "t")], { entrypoint: "codex-exec" })),
      { human: 0, agent: 1 }
    );
  });

  test("bypassPermissions counts even on an interactive entrypoint", () => {
    assert.deepEqual(
      oldRule(
        metaWith([message("human", "t")], {
          entrypoint: "cli",
          permissionMode: "bypassPermissions",
        })
      ),
      { human: 0, agent: 1 }
    );
  });

  test("the entrypoint match is case-insensitive", () => {
    assert.deepEqual(
      oldRule(metaWith([message("human", "t")], { entrypoint: "SDK-Py" })),
      { human: 0, agent: 1 }
    );
  });
});

describe("ISS-5303: oldRule tolerates malformed stored metadata", () => {
  test("no messages field at all", () => {
    assert.deepEqual(oldRule({}), { human: 0, agent: 0 });
  });

  test("a non-array messages field", () => {
    assert.deepEqual(oldRule({ messages: "not-an-array" }), {
      human: 0,
      agent: 0,
    });
    assert.deepEqual(oldRule({ messages: null }), { human: 0, agent: 0 });
  });

  test("non-object message entries are skipped, not counted", () => {
    assert.deepEqual(
      oldRule(
        metaWith([
          null,
          "human",
          42,
          ["human", "t"],
          message("human", "2026-01-01T00:00:00Z"),
        ])
      ),
      { human: 1, agent: 0 }
    );
  });

  test("roles outside human/assistant are skipped", () => {
    assert.deepEqual(
      oldRule(
        metaWith([
          message("system", "t"),
          message("tool", "t"),
          message(undefined, "t"),
          message("assistant", "t"),
        ])
      ),
      { human: 0, agent: 1 }
    );
  });

  test("a missing or non-scalar timestamp disqualifies the turn", () => {
    assert.deepEqual(
      oldRule(
        metaWith([
          message("human", undefined),
          message("assistant", null),
          message("assistant", { at: "2026-01-01" }),
          message("human", "2026-01-01T00:00:00Z"),
        ])
      ),
      { human: 1, agent: 0 }
    );
  });

  test("a non-string entrypoint or permissionMode is not headless", () => {
    assert.deepEqual(
      oldRule(
        metaWith([message("human", "t")], {
          entrypoint: 7,
          permissionMode: { mode: "bypassPermissions" },
        })
      ),
      { human: 1, agent: 0 }
    );
  });
});

describe("ISS-5303: rulingFlag adjudicates against the operator ruling", () => {
  test("a dossier the ruling never named is unflagged", () => {
    assert.deepEqual(rulingFlag("deadbeef", 99), {
      label: "",
      mismatch: false,
    });
  });

  test("a matching count renders the confirmation suffix", () => {
    assert.deepEqual(rulingFlag("3f03251a", 82), {
      label: "  ✓ ruling 82",
      mismatch: false,
    });
  });

  test("a disagreeing count renders FAIL and reports the mismatch", () => {
    assert.deepEqual(rulingFlag("8a406ded", 64), {
      label: "  ✗ ruling expected 65 — FAIL",
      mismatch: true,
    });
  });

  test("every dossier the ruling names is adjudicable", () => {
    for (const [shortId, expected] of Object.entries(RULING_AGENT_COUNTS)) {
      assert.equal(rulingFlag(shortId, expected).mismatch, false, shortId);
      assert.equal(rulingFlag(shortId, expected + 1).mismatch, true, shortId);
    }
  });

  test("an inherited Object.prototype key is not an expectation", () => {
    assert.deepEqual(rulingFlag("toString", 82), {
      label: "",
      mismatch: false,
    });
    assert.deepEqual(rulingFlag("constructor", 82), {
      label: "",
      mismatch: false,
    });
  });

  test("the expectation table is injectable", () => {
    assert.deepEqual(rulingFlag("abcd1234", 7, { abcd1234: 7 }), {
      label: "  ✓ ruling 7",
      mismatch: false,
    });
    assert.deepEqual(rulingFlag("abcd1234", 8, { abcd1234: 7 }), {
      label: "  ✗ ruling expected 7 — FAIL",
      mismatch: true,
    });
    assert.deepEqual(rulingFlag("3f03251a", 82, {}), {
      label: "",
      mismatch: false,
    });
  });

  test("reports the same verdict twice — it holds no state", () => {
    assert.deepEqual(rulingFlag("0bad741d", 24), rulingFlag("0bad741d", 24));
  });
});

describe("ISS-8397: deriveHasTokenEvents mirrors the importer rule", () => {
  test("a session with tokenSeries entries bearing timestamps → true", () => {
    assert.equal(
      deriveHasTokenEvents({
        tokenSeries: [
          {
            timestamp: "2026-01-01T00:00:00Z",
            model: "opus",
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
          },
        ],
      }),
      true
    );
  });

  test("a session with multiple tokenSeries entries → true", () => {
    assert.equal(
      deriveHasTokenEvents({
        tokenSeries: [
          {
            timestamp: "2026-01-01T00:00:00Z",
            model: "opus",
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
          },
          {
            timestamp: "2026-01-01T00:01:00Z",
            model: "sonnet",
            input: 2,
            output: 2,
            cacheRead: 0,
            cacheWrite: 0,
          },
        ],
      }),
      true
    );
  });

  test("a session with empty tokenSeries and no tokensByModel → false", () => {
    assert.equal(deriveHasTokenEvents({ tokenSeries: [] }), false);
  });

  test("a session with no tokenSeries and no tokensByModel → false", () => {
    assert.equal(deriveHasTokenEvents({}), false);
  });

  test("tokenSeries entries with only falsy timestamps → false", () => {
    assert.equal(
      deriveHasTokenEvents({
        tokenSeries: [
          {
            timestamp: "",
            model: "opus",
            input: 1,
            output: 1,
            cacheRead: 0,
            cacheWrite: 0,
          },
          {
            timestamp: null,
            model: "sonnet",
            input: 2,
            output: 2,
            cacheRead: 0,
            cacheWrite: 0,
          },
        ],
      }),
      false
    );
  });

  test("synthesizes from tokensByModel when tokenSeries is absent", () => {
    assert.equal(
      deriveHasTokenEvents({
        tokensByModel: {
          opus: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
        },
        startedAt: "2026-01-01T00:00:00Z",
      }),
      true
    );
  });

  test("tokensByModel with empty startedAt → true (importer falls back to now)", () => {
    assert.equal(
      deriveHasTokenEvents({
        tokensByModel: {
          opus: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
        },
        startedAt: "",
      }),
      true
    );
  });

  test("tokensByModel with null or missing startedAt → true", () => {
    const tokensByModel = {
      opus: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    };
    assert.equal(deriveHasTokenEvents({ tokensByModel }), true);
    assert.equal(
      deriveHasTokenEvents({ tokensByModel, startedAt: null }),
      true
    );
  });

  test("empty tokensByModel → false, whatever startedAt says", () => {
    assert.equal(
      deriveHasTokenEvents({
        tokensByModel: {},
        startedAt: "2026-01-01T00:00:00Z",
      }),
      false
    );
  });

  test("non-object tokenSeries falls back to tokensByModel path", () => {
    assert.equal(
      deriveHasTokenEvents({
        tokenSeries: "not-an-array",
        tokensByModel: {
          opus: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
        },
        startedAt: "2026-01-01T00:00:00Z",
      }),
      true
    );
  });

  test("non-object tokensByModel → false", () => {
    assert.equal(
      deriveHasTokenEvents({ tokensByModel: "not-an-object" }),
      false
    );
    assert.equal(deriveHasTokenEvents({ tokensByModel: null }), false);
    assert.equal(deriveHasTokenEvents({ tokensByModel: [1, 2, 3] }), false);
  });

  test("non-object tokenSeries entries are skipped", () => {
    assert.equal(
      deriveHasTokenEvents({
        tokenSeries: [null, "string", 42, ["array"]],
      }),
      false
    );
  });

  test("at least one truthy timestamp in a mixed series → true", () => {
    assert.equal(
      deriveHasTokenEvents({
        tokenSeries: [
          { timestamp: "", model: "opus" },
          { timestamp: "2026-01-01T00:00:00Z", model: "sonnet" },
        ],
      }),
      true
    );
  });
});

describe("ISS-8397: countAgentOracleEntries follows the ISS-5395 contract", () => {
  const parent = (timestamp: unknown): Record<string, unknown> => ({
    timestamp,
    model: "opus",
  });
  const folded = (timestamp: unknown): Record<string, unknown> => ({
    timestamp,
    model: "opus",
    subagentId: "child-1",
  });

  test("counts a folded subagent's round-trip as a qualifying entry", () => {
    const counts = countAgentOracleEntries({
      tokenSeries: [
        parent("2026-01-01T00:00:00Z"),
        folded("2026-01-01T00:01:00Z"),
        folded("2026-01-01T00:02:00Z"),
      ],
    });

    assert.equal(counts.qualifying, 3);
    assert.equal(counts.parentOnly, 1);
    assert.equal(counts.marked, 2);
  });

  test("parentOnly preserves the retired Option A quantity the ruling names", () => {
    const counts = countAgentOracleEntries({
      tokenSeries: [
        parent("2026-01-01T00:00:00Z"),
        folded("2026-01-01T00:01:00Z"),
      ],
    });

    assert.equal(counts.parentOnly, 1);
    assert.equal(counts.qualifying, counts.parentOnly + counts.marked);
  });

  test("a session with no folded work reads the same under either rule", () => {
    const counts = countAgentOracleEntries({
      tokenSeries: [
        parent("2026-01-01T00:00:00Z"),
        parent("2026-01-01T00:01:00Z"),
      ],
    });

    assert.equal(counts.qualifying, 2);
    assert.equal(counts.parentOnly, 2);
    assert.equal(counts.marked, 0);
  });

  test("entries without a usable timestamp are skipped on both counters", () => {
    const counts = countAgentOracleEntries({
      tokenSeries: [
        parent("not-a-date"),
        parent(42),
        parent(undefined),
        folded("still-not-a-date"),
        parent("2026-01-01T00:00:00Z"),
      ],
    });

    assert.equal(counts.qualifying, 1);
    assert.equal(counts.parentOnly, 1);
    assert.equal(counts.marked, 0);
  });

  test("non-object entries are skipped", () => {
    const counts = countAgentOracleEntries({
      tokenSeries: [
        null,
        "string",
        42,
        ["array"],
        parent("2026-01-01T00:00:00Z"),
      ],
    });

    assert.equal(counts.qualifying, 1);
  });

  test("absent or non-array tokenSeries yields zeros", () => {
    for (const tokenSeries of [undefined, null, "not-an-array", 42, {}]) {
      const counts = countAgentOracleEntries({ tokenSeries });
      assert.deepEqual(counts, { qualifying: 0, parentOnly: 0, marked: 0 });
    }
  });
});

describe("ISS-5303: fea3597-identity-probe.mts is wired to the lib", () => {
  test("imports exactly the four helpers the lib exports for it", () => {
    const entrypoint = parseDesktopScript(PROBE_ENTRYPOINT);

    assert.deepEqual(namedImportsFrom(entrypoint, LIB_MODULE), [
      "countAgentOracleEntries",
      "deriveHasTokenEvents",
      "oldRule",
      "rulingFlag",
    ]);
  });

  test("the imported names are the ones the lib actually exports", () => {
    const imported = namedImportsFrom(
      parseDesktopScript(PROBE_ENTRYPOINT),
      LIB_MODULE
    );
    const exported: Record<string, unknown> = {
      countAgentOracleEntries,
      deriveHasTokenEvents,
      oldRule,
      rulingFlag,
    };

    for (const name of imported) {
      assert.notEqual(
        exported[name],
        undefined,
        `${PROBE_ENTRYPOINT} imports ${name}, which the lib does not export`
      );
    }
  });

  test("keeps no local copy of any helper", () => {
    const declared = declaredFunctionNames(
      parseDesktopScript(PROBE_ENTRYPOINT)
    );

    assert.deepEqual(
      declared.filter(
        (name) =>
          name === "countAgentOracleEntries" ||
          name === "deriveHasTokenEvents" ||
          name === "oldRule" ||
          name === "rulingFlag"
      ),
      []
    );
  });

  test("still calls all four, once per dossier", () => {
    const called = calledIdentifiers(parseDesktopScript(PROBE_ENTRYPOINT));

    assert.equal(
      called.filter((name) => name === "countAgentOracleEntries").length,
      1
    );
    assert.equal(
      called.filter((name) => name === "deriveHasTokenEvents").length,
      1
    );
    assert.equal(called.filter((name) => name === "oldRule").length, 1);
    assert.equal(called.filter((name) => name === "rulingFlag").length, 1);
  });

  test("passes the DERIVED selector to deriveSessionTurnBuckets, not a literal", () => {
    const source = parseDesktopScript(PROBE_ENTRYPOINT);
    const bucketCalls = callArgumentIdentifiers(
      source,
      "deriveSessionTurnBuckets"
    );

    assert.equal(bucketCalls.length, 1);
    const selector = bucketCalls[0][2];
    assert.notEqual(
      selector,
      null,
      "deriveSessionTurnBuckets' third argument is a literal, not the derived selector"
    );
    assert.equal(
      variableInitializerCallees(source)[selector as string],
      "deriveHasTokenEvents"
    );
  });
});
