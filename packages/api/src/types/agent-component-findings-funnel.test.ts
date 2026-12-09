import { describe, expect, it } from "vitest";
import { AgentComponentFindingsDisposition } from "./agent-component-findings-disposition.ts";
import {
  AGENT_COMPONENT_FINDINGS_FUNNEL_INGEST_KEYS,
  AgentComponentFindingsCellsReading,
  AgentComponentFindingsFunnelState,
  type AgentComponentFindingsInvalidationRate,
  agentComponentFindingsInvalidationRate,
  isAgentComponentFindingsFunnel,
  readAgentComponentFindingsFunnel,
  readStoredAgentComponentFindingsCells,
  storedAgentComponentFindingsFunnel,
  storedAgentComponentFindingsWireProjection,
} from "./agent-component-findings-funnel.ts";
import { AgentComponentFindingsProvenance } from "./agent-component-findings-provenance.ts";

const EXPECTED_INGEST_KEYS = [
  "findingsEmitted",
  "findingsInvalidated",
  "findingsProvenance",
];

function emptyTally() {
  return {
    reportingComponents: 0,
    findingsEmitted: 0,
    findingsInvalidated: 0,
    representable: true,
  };
}

describe("readAgentComponentFindingsFunnel", () => {
  it("separates an absent funnel from a measured zero", () => {
    expect(readAgentComponentFindingsFunnel(undefined)).toEqual({
      state: AgentComponentFindingsFunnelState.Unknown,
    });
    expect(
      readAgentComponentFindingsFunnel({
        findingsEmitted: 0,
        findingsInvalidated: 0,
        findingsProvenance: AgentComponentFindingsProvenance.PluginEmitted,
      })
    ).toEqual({
      state: AgentComponentFindingsFunnelState.Measured,
      findingsEmitted: 0,
      findingsInvalidated: 0,
      findingsConfirmed: 0,
      findingsProvenance: AgentComponentFindingsProvenance.PluginEmitted,
    });
  });

  it("derives confirmed rather than reading a stored third number", () => {
    expect(
      readAgentComponentFindingsFunnel({
        findingsEmitted: 10,
        findingsInvalidated: 3,
        findingsProvenance:
          AgentComponentFindingsProvenance.TranscriptRecovered,
      })
    ).toMatchObject({ findingsConfirmed: 7 });
  });

  it("reads an impossible stored pair as unknown, never as a number", () => {
    const impossible = [
      { findingsEmitted: 1.5, findingsInvalidated: 0 },
      { findingsEmitted: Number.POSITIVE_INFINITY, findingsInvalidated: 0 },
      { findingsEmitted: Number.NaN, findingsInvalidated: 0 },
      { findingsEmitted: -1, findingsInvalidated: 0 },
      { findingsEmitted: Number.MAX_SAFE_INTEGER + 2, findingsInvalidated: 0 },
      { findingsEmitted: 2, findingsInvalidated: 3 },
    ];
    for (const funnel of impossible) {
      expect(
        readAgentComponentFindingsFunnel({
          ...funnel,
          findingsProvenance: AgentComponentFindingsProvenance.PluginEmitted,
        })
      ).toEqual({
        state: AgentComponentFindingsFunnelState.Unknown,
      });
    }
  });

  it("reads a legacy row's counts, labelling them unresolved and not plugin-emitted", () => {
    const legacy = readAgentComponentFindingsFunnel({
      findingsEmitted: 9,
      findingsInvalidated: 4,
    });

    expect(legacy).toEqual({
      state: AgentComponentFindingsFunnelState.Measured,
      findingsEmitted: 9,
      findingsInvalidated: 4,
      findingsConfirmed: 5,
      findingsProvenance: AgentComponentFindingsProvenance.Unresolved,
    });
    expect(legacy).not.toMatchObject({
      findingsProvenance: AgentComponentFindingsProvenance.PluginEmitted,
    });
    expect(legacy).not.toMatchObject({
      findingsProvenance: AgentComponentFindingsProvenance.TranscriptRecovered,
    });
  });

  it("keeps the counts when the stored label is null", () => {
    expect(
      readAgentComponentFindingsFunnel({
        findingsEmitted: 3,
        findingsInvalidated: 1,
        findingsProvenance: null,
      })
    ).toEqual({
      state: AgentComponentFindingsFunnelState.Measured,
      findingsEmitted: 3,
      findingsInvalidated: 1,
      findingsConfirmed: 2,
      findingsProvenance: AgentComponentFindingsProvenance.Unresolved,
    });
  });

  it("keeps the counts when the label itself is unrecognized", () => {
    const unknownLabel = readAgentComponentFindingsFunnel({
      findingsEmitted: 9,
      findingsInvalidated: 4,
      findingsProvenance: "future-route",
    });

    expect(unknownLabel).toEqual({
      state: AgentComponentFindingsFunnelState.Measured,
      findingsEmitted: 9,
      findingsInvalidated: 4,
      findingsConfirmed: 5,
      findingsProvenance: AgentComponentFindingsProvenance.Unresolved,
    });
  });

  it("keeps each reading's own label when two routes are folded together", () => {
    const readings = [
      readAgentComponentFindingsFunnel({
        findingsEmitted: 6,
        findingsInvalidated: 1,
        findingsProvenance: AgentComponentFindingsProvenance.PluginEmitted,
      }),
      readAgentComponentFindingsFunnel({
        findingsEmitted: 4,
        findingsInvalidated: 2,
        findingsProvenance:
          AgentComponentFindingsProvenance.TranscriptRecovered,
      }),
    ];

    expect(readings.map((reading) => reading.state)).toEqual([
      AgentComponentFindingsFunnelState.Measured,
      AgentComponentFindingsFunnelState.Measured,
    ]);
    expect(
      readings.map((reading) =>
        reading.state === AgentComponentFindingsFunnelState.Measured
          ? reading.findingsProvenance
          : null
      )
    ).toEqual([
      AgentComponentFindingsProvenance.PluginEmitted,
      AgentComponentFindingsProvenance.TranscriptRecovered,
    ]);
  });
});

describe("AGENT_COMPONENT_FINDINGS_FUNNEL_INGEST_KEYS", () => {
  it("names the label among the keys a boundary must carry", () => {
    expect([...AGENT_COMPONENT_FINDINGS_FUNNEL_INGEST_KEYS].sort()).toEqual(
      [...EXPECTED_INGEST_KEYS].sort()
    );
  });
});

describe("isAgentComponentFindingsFunnel", () => {
  it("rejects a count with no source label instead of defaulting one", () => {
    expect(
      isAgentComponentFindingsFunnel({
        findingsEmitted: 7,
        findingsInvalidated: 2,
      })
    ).toBe(false);
    expect(
      isAgentComponentFindingsFunnel({
        findingsEmitted: 7,
        findingsInvalidated: 2,
        findingsProvenance: undefined,
      })
    ).toBe(false);
    expect(
      isAgentComponentFindingsFunnel({
        findingsEmitted: 7,
        findingsInvalidated: 2,
        findingsProvenance: "measured",
      })
    ).toBe(false);
    expect(
      isAgentComponentFindingsFunnel({
        findingsEmitted: 7,
        findingsInvalidated: 2,
        findingsProvenance:
          AgentComponentFindingsProvenance.TranscriptRecovered,
      })
    ).toBe(true);
  });

  it("rejects the read-side fallback as a declared ingest route", () => {
    expect(
      isAgentComponentFindingsFunnel({
        findingsEmitted: 7,
        findingsInvalidated: 2,
        findingsProvenance: AgentComponentFindingsProvenance.Unresolved,
      })
    ).toBe(false);
    expect(
      isAgentComponentFindingsFunnel({
        findingsEmitted: 7,
        findingsInvalidated: 2,
        findingsProvenance: AgentComponentFindingsProvenance.PluginEmitted,
      })
    ).toBe(true);
    expect(
      readAgentComponentFindingsFunnel({
        findingsEmitted: 7,
        findingsInvalidated: 2,
        findingsProvenance: AgentComponentFindingsProvenance.Unresolved,
      })
    ).toEqual({
      state: AgentComponentFindingsFunnelState.Measured,
      findingsEmitted: 7,
      findingsInvalidated: 2,
      findingsConfirmed: 5,
      findingsProvenance: AgentComponentFindingsProvenance.Unresolved,
    });
  });

  it("reads a kind that declares no findings output as not applicable, not unknown", () => {
    expect(readAgentComponentFindingsFunnel(null, true)).toEqual({
      state: "not_applicable",
    });
    expect(readAgentComponentFindingsFunnel(null, false)).toEqual({
      state: "unknown",
    });
    expect(readAgentComponentFindingsFunnel(null)).toEqual({
      state: "unknown",
    });
  });

  it("keeps a real measurement when the declaration says there should be none", () => {
    expect(
      readAgentComponentFindingsFunnel(
        { findingsEmitted: 3, findingsInvalidated: 1 },
        true
      )
    ).toEqual({
      state: "measured",
      findingsEmitted: 3,
      findingsInvalidated: 1,
      findingsConfirmed: 2,
      findingsProvenance: AgentComponentFindingsProvenance.Unresolved,
    });
  });

  it("never mints not-applicable from an absence it cannot explain", () => {
    for (const absent of [null, undefined]) {
      expect(readAgentComponentFindingsFunnel(absent)).toEqual({
        state: AgentComponentFindingsFunnelState.Unknown,
      });
    }
  });
});

describe("agentComponentFindingsInvalidationRate", () => {
  it("carries the population it was measured over", () => {
    expect(
      agentComponentFindingsInvalidationRate([
        readAgentComponentFindingsFunnel({
          findingsEmitted: 8,
          findingsInvalidated: 2,
          findingsProvenance: AgentComponentFindingsProvenance.PluginEmitted,
        }),
        readAgentComponentFindingsFunnel({
          findingsEmitted: 2,
          findingsInvalidated: 1,
          findingsProvenance: AgentComponentFindingsProvenance.PluginEmitted,
        }),
        readAgentComponentFindingsFunnel(undefined),
      ])
    ).toEqual({
      known: true,
      rate: 0.3,
      findingsEmitted: 10,
      findingsInvalidated: 3,
      reportingComponents: 2,
      populationComponents: 3,
      bySource: {
        [AgentComponentFindingsProvenance.PluginEmitted]: {
          reportingComponents: 2,
          findingsEmitted: 10,
          findingsInvalidated: 3,
          representable: true,
        },
        [AgentComponentFindingsProvenance.TranscriptRecovered]: emptyTally(),
        [AgentComponentFindingsProvenance.Unresolved]: emptyTally(),
      },
    });
  });

  it("refuses a rate whose aggregate left the safe-integer range", () => {
    expect(
      agentComponentFindingsInvalidationRate([
        readAgentComponentFindingsFunnel({
          findingsEmitted: Number.MAX_SAFE_INTEGER,
          findingsInvalidated: 1,
          findingsProvenance: AgentComponentFindingsProvenance.PluginEmitted,
        }),
        readAgentComponentFindingsFunnel({
          findingsEmitted: Number.MAX_SAFE_INTEGER,
          findingsInvalidated: 1,
          findingsProvenance: AgentComponentFindingsProvenance.PluginEmitted,
        }),
      ])
    ).toMatchObject({
      known: false,
      reportingComponents: 2,
      populationComponents: 2,
      bySource: {
        [AgentComponentFindingsProvenance.PluginEmitted]: {
          reportingComponents: 2,
          representable: false,
        },
      },
    });
  });

  it("refuses a rate with no denominator instead of reporting 0%", () => {
    expect(
      agentComponentFindingsInvalidationRate([
        readAgentComponentFindingsFunnel({
          findingsEmitted: 0,
          findingsInvalidated: 0,
          findingsProvenance: AgentComponentFindingsProvenance.PluginEmitted,
        }),
        readAgentComponentFindingsFunnel(undefined),
      ])
    ).toEqual({
      known: false,
      reportingComponents: 1,
      populationComponents: 2,
      bySource: {
        [AgentComponentFindingsProvenance.PluginEmitted]: {
          reportingComponents: 1,
          findingsEmitted: 0,
          findingsInvalidated: 0,
          representable: true,
        },
        [AgentComponentFindingsProvenance.TranscriptRecovered]: emptyTally(),
        [AgentComponentFindingsProvenance.Unresolved]: emptyTally(),
      },
    });
  });

  it("carries the breakdown on the unknown arm too, so no arm quotes a bare population", () => {
    const rate = agentComponentFindingsInvalidationRate([
      readAgentComponentFindingsFunnel({
        findingsEmitted: 0,
        findingsInvalidated: 0,
        findingsProvenance:
          AgentComponentFindingsProvenance.TranscriptRecovered,
      }),
    ]);

    expect(rate.known).toBe(false);
    expect(rate.bySource).toEqual({
      [AgentComponentFindingsProvenance.PluginEmitted]: emptyTally(),
      [AgentComponentFindingsProvenance.TranscriptRecovered]: {
        reportingComponents: 1,
        findingsEmitted: 0,
        findingsInvalidated: 0,
        representable: true,
      },
      [AgentComponentFindingsProvenance.Unresolved]: emptyTally(),
    });
  });

  it("routes an unlabelled legacy reading into the unresolved bucket", () => {
    const rate = agentComponentFindingsInvalidationRate([
      readAgentComponentFindingsFunnel({
        findingsEmitted: 4,
        findingsInvalidated: 1,
      }),
    ]);

    expect(rate).toEqual({
      known: true,
      rate: 0.25,
      findingsEmitted: 4,
      findingsInvalidated: 1,
      reportingComponents: 1,
      populationComponents: 1,
      bySource: {
        [AgentComponentFindingsProvenance.PluginEmitted]: emptyTally(),
        [AgentComponentFindingsProvenance.TranscriptRecovered]: emptyTally(),
        [AgentComponentFindingsProvenance.Unresolved]: {
          reportingComponents: 1,
          findingsEmitted: 4,
          findingsInvalidated: 1,
          representable: true,
        },
      },
    });
  });

  it("distinguishes two populations a bare rate would render identically", () => {
    const plugin = readAgentComponentFindingsFunnel({
      findingsEmitted: 5,
      findingsInvalidated: 1,
      findingsProvenance: AgentComponentFindingsProvenance.PluginEmitted,
    });
    const transcript = readAgentComponentFindingsFunnel({
      findingsEmitted: 5,
      findingsInvalidated: 1,
      findingsProvenance: AgentComponentFindingsProvenance.TranscriptRecovered,
    });

    const allPlugin = agentComponentFindingsInvalidationRate([plugin, plugin]);
    const mixed = agentComponentFindingsInvalidationRate([plugin, transcript]);

    expect(mixed).toMatchObject({
      known: true,
      rate: 0.2,
      findingsEmitted: 10,
      findingsInvalidated: 2,
      reportingComponents: 2,
      populationComponents: 2,
    });
    expect(allPlugin).toMatchObject({
      known: true,
      rate: 0.2,
      findingsEmitted: 10,
      findingsInvalidated: 2,
      reportingComponents: 2,
      populationComponents: 2,
    });
    expect(mixed.bySource).not.toEqual(allPlugin.bySource);
    expect(
      mixed.bySource[AgentComponentFindingsProvenance.TranscriptRecovered]
        .findingsEmitted
    ).toBe(5);
    expect(
      allPlugin.bySource[AgentComponentFindingsProvenance.TranscriptRecovered]
        .findingsEmitted
    ).toBe(0);
  });

  it("makes the breakdown non-optional on both arms of the published rate", () => {
    const arms: AgentComponentFindingsInvalidationRate[] = [
      {
        known: false,
        reportingComponents: 0,
        populationComponents: 0,
        bySource: {
          [AgentComponentFindingsProvenance.PluginEmitted]: emptyTally(),
          [AgentComponentFindingsProvenance.TranscriptRecovered]: emptyTally(),
          [AgentComponentFindingsProvenance.Unresolved]: emptyTally(),
        },
      },
      {
        known: true,
        rate: 0,
        findingsEmitted: 1,
        findingsInvalidated: 0,
        reportingComponents: 1,
        populationComponents: 1,
        bySource: {
          [AgentComponentFindingsProvenance.PluginEmitted]: {
            reportingComponents: 1,
            findingsEmitted: 1,
            findingsInvalidated: 0,
            representable: true,
          },
          [AgentComponentFindingsProvenance.TranscriptRecovered]: emptyTally(),
          [AgentComponentFindingsProvenance.Unresolved]: emptyTally(),
        },
      },
    ];

    for (const arm of arms) {
      expect(Object.keys(arm.bySource).sort()).toEqual(
        ["plugin-emitted", "transcript-recovered", "unresolved"].sort()
      );
    }
  });

  it("counts a not-applicable component in the population and not in the rate", () => {
    expect(
      agentComponentFindingsInvalidationRate([
        readAgentComponentFindingsFunnel({
          findingsEmitted: 4,
          findingsInvalidated: 1,
        }),
        { state: AgentComponentFindingsFunnelState.NotApplicable },
        readAgentComponentFindingsFunnel(null),
      ])
    ).toEqual({
      known: true,
      rate: 0.25,
      findingsEmitted: 4,
      findingsInvalidated: 1,
      reportingComponents: 1,
      populationComponents: 3,
      bySource: {
        [AgentComponentFindingsProvenance.PluginEmitted]: {
          reportingComponents: 0,
          findingsEmitted: 0,
          findingsInvalidated: 0,
          representable: true,
        },
        [AgentComponentFindingsProvenance.TranscriptRecovered]: {
          reportingComponents: 0,
          findingsEmitted: 0,
          findingsInvalidated: 0,
          representable: true,
        },
        [AgentComponentFindingsProvenance.Unresolved]: {
          reportingComponents: 1,
          findingsEmitted: 4,
          findingsInvalidated: 1,
          representable: true,
        },
      },
    });
  });
});

describe("storedAgentComponentFindingsFunnel", () => {
  it("reads a measured pair back from bigint cells", () => {
    expect(storedAgentComponentFindingsFunnel(10n, 3n)).toEqual({
      findingsEmitted: 10,
      findingsInvalidated: 3,
    });
  });

  it("reads a genuine zero as measured, not as absent", () => {
    expect(storedAgentComponentFindingsFunnel(0, 0)).toEqual({
      findingsEmitted: 0,
      findingsInvalidated: 0,
    });
  });

  it("reads a half-set pair as not measured, in EITHER direction", () => {
    expect(storedAgentComponentFindingsFunnel(10, null)).toBeNull();
    expect(storedAgentComponentFindingsFunnel(null, 3)).toBeNull();
  });

  it("refuses a blank cell rather than reading it as a measured zero", () => {
    expect(storedAgentComponentFindingsFunnel("", "")).toBeNull();
    expect(storedAgentComponentFindingsFunnel("  ", 0)).toBeNull();
  });

  it.each([
    ["negative emitted", -1, 0],
    ["negative invalidated", 5, -1],
    ["fractional emitted", 1.5, 0],
    ["fractional invalidated", 5, 1.5],
    ["emitted past the safe-integer range", Number.MAX_SAFE_INTEGER + 2, 0],
    ["non-finite emitted", Number.POSITIVE_INFINITY, 0],
    ["invalidated exceeding emitted", 2, 3],
  ])("refuses %s", (_label, emitted, invalidated) => {
    expect(storedAgentComponentFindingsFunnel(emitted, invalidated)).toBeNull();
  });

  it("refuses a corrupt text cell instead of emitting NaN", () => {
    expect(storedAgentComponentFindingsFunnel("seven", 0)).toBeNull();
  });
});

describe("readStoredAgentComponentFindingsCells", () => {
  it("separates a never-written pair from a corrupt one", () => {
    expect(readStoredAgentComponentFindingsCells(null, null)).toEqual({
      reading: AgentComponentFindingsCellsReading.Absent,
    });
    expect(readStoredAgentComponentFindingsCells(undefined, undefined)).toEqual(
      { reading: AgentComponentFindingsCellsReading.Absent }
    );
  });

  it.each([
    ["a half-set pair", 10, null],
    ["a half-set pair the other way", null, 3],
    ["a blank cell", "", 0],
    ["a corrupt text cell", "seven", 0],
    ["a negative count", -1, 0],
    ["a fractional count", 1.5, 0],
    ["an inverted pair", 2, 3],
  ])("reports %s as invalid rather than absent", (_label, a, b) => {
    expect(readStoredAgentComponentFindingsCells(a, b)).toEqual({
      reading: AgentComponentFindingsCellsReading.Invalid,
    });
  });

  it("reads a measured pair, zero included", () => {
    expect(readStoredAgentComponentFindingsCells(10n, 3n)).toEqual({
      reading: AgentComponentFindingsCellsReading.Measured,
      funnel: { findingsEmitted: 10, findingsInvalidated: 3 },
    });
    expect(readStoredAgentComponentFindingsCells(0, 0)).toEqual({
      reading: AgentComponentFindingsCellsReading.Measured,
      funnel: { findingsEmitted: 0, findingsInvalidated: 0 },
    });
  });
});

describe("storedAgentComponentFindingsWireProjection", () => {
  it("emits the pair with a disposition the pair agrees with", () => {
    expect(
      storedAgentComponentFindingsWireProjection(3n, 1n, "measured-this-run")
    ).toEqual({
      findingsEmitted: 3,
      findingsInvalidated: 1,
      findingsDisposition: AgentComponentFindingsDisposition.MeasuredThisRun,
    });
  });

  it("drops a disposition the emitted pair contradicts, keeping the pair", () => {
    expect(
      storedAgentComponentFindingsWireProjection(3n, 1n, "withheld-byte-gated")
    ).toEqual({ findingsEmitted: 3, findingsInvalidated: 1 });
  });

  it("drops a measuring disposition when the pair itself was dropped", () => {
    expect(
      storedAgentComponentFindingsWireProjection(3n, null, "measured-this-run")
    ).toEqual({});
  });

  it("emits a withholding on a row with no pair", () => {
    expect(
      storedAgentComponentFindingsWireProjection(
        null,
        null,
        "withheld-unreadable"
      )
    ).toEqual({
      findingsDisposition: AgentComponentFindingsDisposition.WithheldUnreadable,
    });
  });

  it("drops the read-side fallback and a member this build cannot place", () => {
    expect(
      storedAgentComponentFindingsWireProjection(null, null, "unrecorded")
    ).toEqual({});
    expect(
      storedAgentComponentFindingsWireProjection(
        null,
        null,
        "withheld-from-a-newer-build"
      )
    ).toEqual({});
    expect(
      storedAgentComponentFindingsWireProjection(null, null, null)
    ).toEqual({});
  });
});
