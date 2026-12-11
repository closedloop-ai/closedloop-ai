import assert from "node:assert/strict";
import { test } from "vitest";
import {
  CLAMPED_KEY_SUFFIX_HEADROOM,
  clampUnknownValue,
  HistoricalParseWorkerLimits,
  SESSION_UNKNOWN_PAYLOAD_COVERAGE,
  SESSION_USAGE_EXTRAS_UNKNOWN_PAYLOAD_COVERAGE,
  SUBAGENT_UNKNOWN_PAYLOAD_COVERAGE,
  TOOL_USE_UNKNOWN_PAYLOAD_COVERAGE,
  TRUNCATED_TEXT_SUFFIX,
  TRUNCATED_UNKNOWN_VALUE,
  UnknownPayloadCoverage,
} from "../src/main/collectors/engine/historical-parse-worker-limits-and-clamping.js";
import {
  createHistoricalParseWorkerParsedResponse,
  HistoricalParseWorkerResponseType,
  historicalParseWorkerResponseSchema,
} from "../src/main/collectors/engine/historical-parse-worker-protocol.js";
import { clampSessionsForWorkerResponse } from "../src/main/collectors/engine/historical-parse-worker-response-budget.js";
import {
  NormalizedDefinitionKind,
  type NormalizedDefinitionSnapshot,
  type NormalizedSession,
} from "../src/main/collectors/types.js";
import { makeSession } from "./historical-parse-worker-response-support.js";

const OVER_LONG_TEXT = "x".repeat(
  HistoricalParseWorkerLimits.maxLongTextLength + 1
);
const OVER_LONG_KEY = "k".repeat(
  HistoricalParseWorkerLimits.maxShortTextLength + 1
);

test("clampSessionsForWorkerResponse bounds oversized unknown payloads to a valid response", () => {
  assert.equal(
    historicalParseWorkerResponseSchema.safeParse({
      type: HistoricalParseWorkerResponseType.Parsed,
      requestId: "historical-parse-1",
      sessions: [makeUnboundedPayloadSession("unbounded-payloads")],
    }).success,
    false
  );

  const clamped = clampSessionsForWorkerResponse([
    makeUnboundedPayloadSession("unbounded-payloads"),
  ]).sessions;
  const result = historicalParseWorkerResponseSchema.safeParse({
    type: HistoricalParseWorkerResponseType.Parsed,
    requestId: "historical-parse-1",
    sessions: clamped,
  });

  assert.equal(result.success, true);
  const [session] = clamped;
  assert.ok(session);
  assert.equal(session.toolUses.length, 3);
  const [firstToolUse] = session.toolUses;
  assert.ok(firstToolUse);
  const clampedContent = (firstToolUse.input as { content: string }).content;
  assert.ok(
    Buffer.byteLength(clampedContent) <=
      HistoricalParseWorkerLimits.maxLongTextLength
  );
  assert.ok(clampedContent.startsWith("xxx"));
  assert.ok(
    Array.isArray(session?.toolUses[1]?.output) &&
      session.toolUses[1].output.length <=
        HistoricalParseWorkerLimits.maxUnknownArrayItems
  );
  assert.equal(session?.toolUses[1]?.name, "Bash");
  const subagent = session?.subagents?.[0];
  assert.equal(subagent?.toolUses?.length, 1);
  assert.equal(subagent?.metadata?.elapsedMs, null);
});

test("clampUnknownValue degrades each out-of-bounds shape to its documented form", () => {
  assert.equal(
    clampUnknownValue(Number.POSITIVE_INFINITY, 0),
    null,
    "a non-finite number becomes null"
  );
  assert.equal(
    Buffer.byteLength(clampUnknownValue(OVER_LONG_TEXT, 0) as string),
    HistoricalParseWorkerLimits.maxLongTextLength,
    "an oversized string truncates to the byte cap"
  );
  assert.equal(
    (clampUnknownValue(makeOverLongArray(), 0) as unknown[]).length,
    HistoricalParseWorkerLimits.maxUnknownArrayItems,
    "an oversized array drops trailing entries"
  );
  assert.equal(
    Object.keys(clampUnknownValue(makeOverWideRecord(), 0) as object).length,
    HistoricalParseWorkerLimits.maxUnknownObjectKeys,
    "an over-wide record drops trailing keys"
  );

  let atDepth = clampUnknownValue(makeOverDeepValue(), 0);
  for (
    let depth = 0;
    depth < HistoricalParseWorkerLimits.maxUnknownDepth;
    depth++
  ) {
    atDepth = (atDepth as { nested: unknown }).nested;
  }
  assert.equal(atDepth, TRUNCATED_UNKNOWN_VALUE);

  assert.equal(clampUnknownValue(new Date(), 0), TRUNCATED_UNKNOWN_VALUE);
  assert.equal(clampUnknownValue(new Map(), 0), TRUNCATED_UNKNOWN_VALUE);
  assert.equal(clampUnknownValue(undefined, 0), TRUNCATED_UNKNOWN_VALUE);
  assert.equal(
    clampUnknownValue(() => "x", 0),
    TRUNCATED_UNKNOWN_VALUE
  );
  const nullProto = Object.assign(Object.create(null), { a: 1 });
  assert.deepEqual(clampUnknownValue(nullProto, 0), nullProto);
});

test("clamping a record keeps truncated keys distinct and codepoint-clean", () => {
  const sharedPrefix = "k".repeat(
    HistoricalParseWorkerLimits.maxShortTextLength
  );
  const clamped = clampUnknownValue(
    { [`${sharedPrefix}alpha`]: 1, [`${sharedPrefix}beta`]: 2 },
    0
  ) as Record<string, unknown>;

  assert.equal(
    Object.keys(clamped).length,
    2,
    "a truncation collision must not swallow the second value"
  );
  assert.deepEqual(Object.values(clamped).sort(), [1, 2]);
  for (const key of Object.keys(clamped)) {
    assert.ok(key.length <= HistoricalParseWorkerLimits.maxShortTextLength);
  }

  const surrogateKey = `${"k".repeat(
    HistoricalParseWorkerLimits.maxShortTextLength - 1
  )}😀tail`;
  const [surrogateClamped] = Object.keys(
    clampUnknownValue({ [surrogateKey]: 1 }, 0) as Record<string, unknown>
  );
  const lastUnit = (surrogateClamped as string).charCodeAt(
    (surrogateClamped as string).length - 1
  );
  assert.ok(
    !(lastUnit >= 0xd8_00 && lastUnit <= 0xdb_ff),
    "clamped key must not end on a lone high surrogate"
  );
});

test("a colliding key stays well-formed at the DISAMBIGUATION boundary too", () => {
  const boundary =
    HistoricalParseWorkerLimits.maxShortTextLength -
    CLAMPED_KEY_SUFFIX_HEADROOM;
  const shared = `${"k".repeat(boundary - 1)}😀${"m".repeat(
    HistoricalParseWorkerLimits.maxShortTextLength
  )}`;

  const clamped = clampUnknownValue(
    { [`${shared}a`]: 1, [`${shared}b`]: 2 },
    0
  ) as Record<string, unknown>;

  assert.equal(Object.keys(clamped).length, 2);
  for (const key of Object.keys(clamped)) {
    assert.equal(
      hasLoneSurrogate(key),
      false,
      `clamped key must not contain a lone surrogate: ${key.length} units`
    );
  }
});

function hasLoneSurrogate(text: string): boolean {
  for (let index = 0; index < text.length; index++) {
    const unit = text.charCodeAt(index);
    const isHigh = unit >= 0xd8_00 && unit <= 0xdb_ff;
    const isLow = unit >= 0xdc_00 && unit <= 0xdf_ff;
    if (isHigh) {
      const next = text.charCodeAt(index + 1);
      if (!(next >= 0xdc_00 && next <= 0xdf_ff)) {
        return true;
      }
      index++;
    } else if (isLow) {
      return true;
    }
  }
  return false;
}

test("a plain long-text field is measured in the units its schema measures", () => {
  const accented = "é".repeat(1_100_000);
  assert.ok(
    accented.length <= HistoricalParseWorkerLimits.maxLongTextLength &&
      Buffer.byteLength(accented) >
        HistoricalParseWorkerLimits.maxLongTextLength,
    "fixture must be schema-valid by code units and over the cap by bytes"
  );

  const [clamped] = clampSessionsForWorkerResponse([
    { ...makeSession("accented"), name: accented },
  ]).sessions;

  assert.equal(clamped?.name, accented, "a schema-valid field is left alone");

  const clampedUnknown = clampUnknownValue(accented, 0) as string;
  assert.ok(
    Buffer.byteLength(clampedUnknown) <=
      HistoricalParseWorkerLimits.maxLongTextLength
  );
  assert.notEqual(clampedUnknown, accented);
});

test("every truncation this module performs is marked in the value itself", () => {
  const truncatedText = clampUnknownValue(OVER_LONG_TEXT, 0) as string;
  assert.ok(
    truncatedText.endsWith(TRUNCATED_TEXT_SUFFIX),
    "a shortened string carries the truncation marker"
  );
  assert.equal(
    OVER_LONG_TEXT.startsWith(truncatedText),
    false,
    "a shortened string must not be indistinguishable from a complete prefix"
  );
  assert.ok(
    Buffer.byteLength(truncatedText) <=
      HistoricalParseWorkerLimits.maxLongTextLength,
    "the marker is spent INSIDE the cap, not added on top of it"
  );

  const truncatedArray = clampUnknownValue(makeOverLongArray(), 0) as unknown[];
  assert.equal(
    truncatedArray.at(-1),
    TRUNCATED_UNKNOWN_VALUE,
    "a dropped array tail is marked in the last slot"
  );
  assert.equal(
    truncatedArray.length,
    HistoricalParseWorkerLimits.maxUnknownArrayItems
  );

  const truncatedRecord = clampUnknownValue(makeOverWideRecord(), 0) as Record<
    string,
    unknown
  >;
  assert.equal(
    truncatedRecord[TRUNCATED_UNKNOWN_VALUE],
    TRUNCATED_UNKNOWN_VALUE,
    "a dropped record tail is marked with a reserved entry"
  );
  assert.equal(
    Object.keys(truncatedRecord).length,
    HistoricalParseWorkerLimits.maxUnknownObjectKeys
  );

  assert.equal(clampUnknownValue("short", 0), "short");
  assert.deepEqual(clampUnknownValue([1, 2, 3], 0), [1, 2, 3]);
});

test("subagent metadata is bounded by entry count, not only by key length", () => {
  const session = makeSession("wide-metadata");
  session.subagents = [
    {
      id: "agent-1",
      name: "Researcher",
      metadata: Object.fromEntries(
        Array.from({ length: 5000 }, (_, index) => [`k${index}`, true])
      ),
    },
  ];

  const [clamped] = clampSessionsForWorkerResponse([session]).sessions;

  assert.equal(
    Object.keys(clamped?.subagents?.[0]?.metadata ?? {}).length,
    HistoricalParseWorkerLimits.maxUnknownObjectKeys
  );
});

test("createHistoricalParseWorkerParsedResponse keeps sessions with oversized unknown payloads", () => {
  const response = createHistoricalParseWorkerParsedResponse(
    "historical-parse-1",
    [makeUnboundedPayloadSession("unbounded-payloads")]
  );

  assert.equal(response.type, HistoricalParseWorkerResponseType.Parsed);
});

test("clampSessionsForWorkerResponse leaves already-bounded sessions unchanged", () => {
  const session = makeSession("bounded");
  session.teams = [{ name: "core" }];
  session.compactions = [{ at: "2026-06-07T12:00:00.000Z" }];
  session.toolUses = [
    {
      name: "Read",
      timestamp: "2026-06-07T12:00:00.000Z",
      input: { path: "/workspace/project/a.ts" },
      output: "ok",
    },
  ];

  const [clamped] = clampSessionsForWorkerResponse([session]).sessions;

  assert.equal(clamped?.teams[0], session.teams[0]);
  assert.equal(clamped?.compactions[0], session.compactions[0]);
  assert.equal(clamped?.toolUses[0], session.toolUses[0]);
});

test("every field the coverage tables mark as bounded is actually clamped", () => {
  const boundedFields = [
    ...coveredFields("session", SESSION_UNKNOWN_PAYLOAD_COVERAGE),
    ...coveredFields(
      "usageExtras",
      SESSION_USAGE_EXTRAS_UNKNOWN_PAYLOAD_COVERAGE
    ),
    ...coveredFields("toolUse", TOOL_USE_UNKNOWN_PAYLOAD_COVERAGE),
    ...coveredFields("subagent", SUBAGENT_UNKNOWN_PAYLOAD_COVERAGE),
  ].sort();

  const plantedFields = [
    ...new Set(
      Object.keys(UNBOUNDED_FIELD_PLANTERS).map(
        (name) => name.split(":")[0] as string
      )
    ),
  ].sort();
  assert.deepEqual(
    boundedFields,
    plantedFields,
    "a coverage-table field gained or lost bounded status without a planted case here"
  );

  for (const [field, plant] of Object.entries(UNBOUNDED_FIELD_PLANTERS)) {
    const raw = makeSession(`unbounded-${field}`);
    plant(raw);
    assert.equal(
      historicalParseWorkerResponseSchema.safeParse({
        type: HistoricalParseWorkerResponseType.Parsed,
        requestId: "historical-parse-1",
        sessions: [raw],
      }).success,
      false,
      `${field}: the planted value should be rejected before clamping`
    );

    const planted = makeSession(`unbounded-${field}`);
    plant(planted);
    assert.equal(
      historicalParseWorkerResponseSchema.safeParse({
        type: HistoricalParseWorkerResponseType.Parsed,
        requestId: "historical-parse-1",
        sessions: clampSessionsForWorkerResponse([planted]).sessions,
      }).success,
      true,
      `${field}: the clamp did not bound this field`
    );
  }
});

function coveredFields(owner: string, table: Record<string, string>): string[] {
  return Object.entries(table)
    .filter(([, coverage]) => coverage !== UnknownPayloadCoverage.None)
    .map(([field]) => `${owner}.${field}`);
}

function makeOverLongToolUseInput(): { content: string } {
  return { content: OVER_LONG_TEXT };
}

function makeOverDeepValue(): unknown {
  let value: unknown = "leaf";
  for (let i = 0; i < HistoricalParseWorkerLimits.maxUnknownDepth + 1; i++) {
    value = { nested: value };
  }
  return value;
}

function makeOverLongArray(): number[] {
  return Array.from(
    { length: HistoricalParseWorkerLimits.maxUnknownArrayItems + 1 },
    (_, index) => index
  );
}

function makeOverWideRecord(): Record<string, number> {
  return Object.fromEntries(
    Array.from(
      { length: HistoricalParseWorkerLimits.maxUnknownObjectKeys + 1 },
      (_, index) => [`key-${index}`, index]
    )
  );
}

const UNBOUNDED_FIELD_PLANTERS: Record<
  string,
  (session: NormalizedSession) => void
> = {
  "session.teams": (session) => {
    session.teams = [makeOverWideRecord()];
  },
  "session.compactions": (session) => {
    session.compactions = [makeOverDeepValue()];
  },
  "session.usageExtras": (session) => {
    session.usageExtras.service_tiers = [makeOverLongArray()];
  },
  "usageExtras.service_tiers": (session) => {
    session.usageExtras.service_tiers = [makeOverWideRecord()];
  },
  "usageExtras.speeds": (session) => {
    session.usageExtras.speeds = [makeOverDeepValue()];
  },
  "usageExtras.inference_geos": (session) => {
    session.usageExtras.inference_geos = [Number.POSITIVE_INFINITY];
  },
  "session.toolUses": (session) => {
    session.toolUses = [
      {
        name: "Write",
        timestamp: "2026-06-07T12:00:00.000Z",
        input: makeOverLongToolUseInput(),
      },
    ];
  },
  "session.mcpCallEvidence": (session) => {
    session.mcpCallEvidence = [
      {
        name: "closedloop__get-document",
        mcpServer: "closedloop",
        mcpMethod: "get-document",
        timestamp: "2026-06-07T12:00:00.000Z",
        input: makeOverLongToolUseInput(),
      },
    ];
  },
  "toolUse.input": (session) => {
    session.toolUses = [
      {
        name: "Bash",
        timestamp: "2026-06-07T12:00:00.000Z",
        input: makeOverDeepValue(),
      },
    ];
  },
  "toolUse.output": (session) => {
    session.toolUses = [
      {
        name: "Bash",
        timestamp: "2026-06-07T12:00:00.000Z",
        output: new Date("2026-06-07T12:00:00.000Z"),
      },
    ];
  },
  "session.subagents": (session) => {
    session.subagents = [
      {
        id: "agent-1",
        name: "Researcher",
        toolUses: [
          {
            name: "Read",
            timestamp: "2026-06-07T12:00:30.000Z",
            input: makeOverLongToolUseInput(),
          },
        ],
      },
    ];
  },
  "subagent.toolUses": (session) => {
    session.subagents = [
      {
        id: "agent-1",
        name: "Researcher",
        toolUses: [
          {
            name: "Bash",
            timestamp: "2026-06-07T12:00:30.000Z",
            output: makeOverLongArray(),
          },
        ],
      },
    ];
  },
  "subagent.metadata": (session) => {
    session.subagents = [
      {
        id: "agent-1",
        name: "Researcher",
        metadata: { elapsedMs: Number.POSITIVE_INFINITY },
      },
    ];
  },
  "subagent.metadata:key": (session) => {
    session.subagents = [
      {
        id: "agent-1",
        name: "Researcher",
        metadata: { [OVER_LONG_KEY]: 1 },
      },
    ];
  },
  "session.name": (session) => {
    session.name = OVER_LONG_TEXT;
  },
  "session.messages": (session) => {
    session.messages = [
      {
        role: "assistant",
        text: OVER_LONG_TEXT,
        timestamp: "2026-06-07T12:00:00.000Z",
      },
    ];
  },
  "session.apiErrors": (session) => {
    session.apiErrors = [
      { message: OVER_LONG_TEXT, timestamp: "2026-06-07T12:00:00.000Z" },
    ];
  },
  "session.toolResultErrors": (session) => {
    session.toolResultErrors = [
      { content: OVER_LONG_TEXT, timestamp: "2026-06-07T12:00:00.000Z" },
    ];
  },
  "session.plans": (session) => {
    session.plans = [
      { content: OVER_LONG_TEXT, timestamp: "2026-06-07T12:00:00.000Z" },
    ];
  },
  "session.hooks": (session) => {
    session.hooks = [
      {
        name: "PreToolUse",
        event: "PreToolUse",
        command: OVER_LONG_TEXT,
        succeeded: true,
        timestamp: "2026-06-07T12:00:00.000Z",
      },
    ];
  },
  "session.prLinks": (session) => {
    session.prLinks = [{ number: "1", url: OVER_LONG_TEXT }];
  },
  "session.artifacts": (session) => {
    session.artifacts = {
      ...session.artifacts,
      prs: [{ number: "1", url: OVER_LONG_TEXT }],
    };
  },
  "session.slashCommands": (session) => {
    session.slashCommands = [
      {
        name: "design",
        timestamp: "2026-06-07T12:00:00.000Z",
        definitionSnapshot: makeOverLongDefinitionSnapshot(),
      },
    ];
  },
  "session.skills": (session) => {
    session.skills = [
      {
        name: "live-vqa-harness",
        timestamp: "2026-06-07T12:00:00.000Z",
        definitionSnapshot: makeOverLongDefinitionSnapshot(),
      },
    ];
  },
  "toolUse.definitionSnapshot": (session) => {
    session.toolUses = [
      {
        name: "Skill",
        timestamp: "2026-06-07T12:00:00.000Z",
        definitionSnapshot: makeOverLongDefinitionSnapshot(),
      },
    ];
  },
  "subagent.task": (session) => {
    session.subagents = [
      { id: "agent-1", name: "Researcher", task: OVER_LONG_TEXT },
    ];
  },
  "subagent.definitionSnapshot": (session) => {
    session.subagents = [
      {
        id: "agent-1",
        name: "Researcher",
        definitionSnapshot: makeOverLongDefinitionSnapshot(),
      },
    ];
  },
};

function makeOverLongDefinitionSnapshot(): NormalizedDefinitionSnapshot {
  return {
    kind: NormalizedDefinitionKind.Skill,
    rawName: "big",
    normalizedName: "big",
    content: OVER_LONG_TEXT,
    capturedAt: "2026-06-07T12:00:00.000Z",
  };
}

function makeUnboundedPayloadSession(sessionId: string): NormalizedSession {
  const session = makeSession(sessionId);
  session.toolUses = [
    {
      name: "Write",
      timestamp: "2026-06-07T12:00:00.000Z",
      input: makeOverLongToolUseInput(),
    },
    {
      name: "Bash",
      timestamp: "2026-06-07T12:00:01.000Z",
      input: makeOverDeepValue(),
      output: makeOverLongArray(),
    },
    {
      name: "Read",
      timestamp: "2026-06-07T12:00:02.000Z",
      input: makeOverWideRecord(),
    },
  ];
  session.subagents = [
    {
      id: "agent-1",
      name: "Researcher",
      toolUses: [
        {
          name: "Read",
          timestamp: "2026-06-07T12:00:30.000Z",
          input: makeOverLongToolUseInput(),
        },
      ],
      metadata: { elapsedMs: Number.POSITIVE_INFINITY },
    },
  ];
  return session;
}
