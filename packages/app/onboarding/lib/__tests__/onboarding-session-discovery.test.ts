import { describe, expect, it } from "vitest";
import {
  getSourceProgressPercent,
  OnboardingAnalysisEstimateStatus,
  type OnboardingAnalysisProgress,
  OnboardingAnalysisProgressStatus,
  OnboardingProgressOperand,
  type OnboardingSessionDiscovery,
  type OnboardingSessionSource,
} from "../../components/guided-onboarding-data";
import {
  foldOnboardingSessionDiscovery,
  type OnboardingDiscoveryInput,
  OnboardingEnumerationQuality,
  type OnboardingHarnessSessions,
} from "../onboarding-session-discovery";

describe("foldOnboardingSessionDiscovery", () => {
  it("sums the detected rows to the stated total, and excludes a harness reported only in analyzed", () => {
    const { discovery } = foldOnboardingSessionDiscovery(
      input({
        analyzed: [
          harness("claude-code", 100),
          harness("codex", 10),
          harness("cursor", 5),
        ],
        found: [harness("claude-code", 120), harness("codex", 30)],
      })
    );

    const measured = expectMeasured(discovery);
    expect(measured.sessionsFound).toBe(150);
    expect(measured.sessionsAnalyzed).toBe(110);
    expect(measured.sources.map((source) => source.label)).toEqual([
      "Label:claude-code",
      "Label:codex",
    ]);
    expect(sumDetectedFound(measured.sources)).toBe(measured.sessionsFound);
  });

  it("never rounds a ratio into either end: 3,985 of 4,004 is 99 and 1 of 4,004 is 1", () => {
    const nearlyDone = foldOnboardingSessionDiscovery(
      input({ analyzed: [harness("a", 3985)], found: [harness("a", 4004)] })
    );
    expect(nearlyDone.progress).toEqual({
      percent: 99,
      status: OnboardingAnalysisProgressStatus.Measured,
    });

    const justStarted = foldOnboardingSessionDiscovery(
      input({ analyzed: [harness("a", 1)], found: [harness("a", 4004)] })
    );
    expect(justStarted.progress).toEqual({
      percent: 1,
      status: OnboardingAnalysisProgressStatus.Measured,
    });

    const done = foldOnboardingSessionDiscovery(
      input({ analyzed: [harness("a", 4004)], found: [harness("a", 4004)] })
    );
    expect(done.progress).toEqual({
      percent: 100,
      status: OnboardingAnalysisProgressStatus.Measured,
    });
  });

  it("derives the session-ratio percent from the two reported counts", () => {
    const { progress } = foldOnboardingSessionDiscovery(
      input({
        analyzed: [harness("a", 3)],
        found: [harness("a", 10)],
      })
    );

    expect(progress).toEqual({
      percent: 30,
      status: OnboardingAnalysisProgressStatus.Measured,
    });
  });

  it("states a full ratio from the counts alone, with no completeness caveat in the way (ISS-8346 ruling 2026-09-04)", () => {
    const { discovery, progress } = foldOnboardingSessionDiscovery(
      input({
        analyzed: [harness("a", 5)],
        found: [harness("a", 5)],
      })
    );

    const measured = expectMeasured(discovery);
    expect(measured.sessionsFound).toBe(5);
    expect(measured.sources).toHaveLength(1);
    expect(progress).toEqual({
      percent: 100,
      status: OnboardingAnalysisProgressStatus.Measured,
    });
  });

  it("withdraws the counts and rows entirely, while a supplied logBytes still renders", () => {
    const shared = {
      analyzed: [harness("a", 5)],
      found: [harness("a", 5)],
      logBytes: 12_345,
    };

    const withdrawn = expectMeasured(
      foldOnboardingSessionDiscovery(
        input({ ...shared, quality: OnboardingEnumerationQuality.Withdrawn })
      ).discovery
    );
    expect(withdrawn.sessionsFound).toBeNull();
    expect(withdrawn.sessionsAnalyzed).toBeNull();
    expect(withdrawn.sources).toHaveLength(0);
    expect(withdrawn.logBytes).toBe(12_345);

    const control = expectMeasured(
      foldOnboardingSessionDiscovery(
        input({ ...shared, quality: OnboardingEnumerationQuality.Whole })
      ).discovery
    );
    expect(control.sessionsFound).toBe(5);
    expect(control.sources).toHaveLength(1);
  });

  it("withdraws the count rather than stating a zero, for either an all-zero list or an empty one", () => {
    for (const found of [
      [harness("a", 0), harness("b", 0)],
      [],
    ] satisfies (readonly OnboardingHarnessSessions[])[]) {
      const { discovery, progress } = foldOnboardingSessionDiscovery(
        input({ analyzed: [harness("a", 0)], found, logBytes: 999 })
      );

      const measured = expectMeasured(discovery);
      expect(measured.sessionsFound).toBeNull();
      expect(measured.sessionsAnalyzed).toBeNull();
      expect(measured.sources).toHaveLength(0);
      expect(progress).toEqual({
        status: OnboardingAnalysisProgressStatus.Unknown,
      });
    }
  });

  it("still states a surviving subset when only SOME rows are dropped", () => {
    const { discovery } = foldOnboardingSessionDiscovery(
      input({ found: [harness("a", 0), harness("b", 7)] })
    );

    const measured = expectMeasured(discovery);
    expect(measured.sessionsFound).toBe(7);
    expect(measured.sources).toHaveLength(1);
  });

  it("falls back to the byte remainder when no session count is reported", () => {
    const { progress } = foldOnboardingSessionDiscovery(
      input({ bytes: { eligible: 100, remaining: 40 }, found: null })
    );
    expect(progress).toEqual({
      percent: 60,
      status: OnboardingAnalysisProgressStatus.Measured,
    });
  });

  it("lets a complete estimate claim 100% only when no session ratio or byte fallback applied — a 3/10 ratio still reports 30", () => {
    const { progress: ratioProgress } = foldOnboardingSessionDiscovery(
      input({
        analyzed: [harness("a", 3)],
        estimate: { status: OnboardingAnalysisEstimateStatus.Complete },
        found: [harness("a", 10)],
      })
    );
    expect(ratioProgress).toEqual({
      percent: 30,
      status: OnboardingAnalysisProgressStatus.Measured,
    });

    const { progress: fallbackProgress } = foldOnboardingSessionDiscovery(
      input({
        bytes: null,
        estimate: { status: OnboardingAnalysisEstimateStatus.Complete },
        found: null,
      })
    );
    expect(fallbackProgress).toEqual({
      percent: 100,
      status: OnboardingAnalysisProgressStatus.Measured,
    });
  });

  it("lets a complete estimate claim 100% under every enumeration quality (ISS-8346 ruling 2026-09-04)", () => {
    const completeEstimate = {
      analyzed: null,
      bytes: null,
      estimate: { status: OnboardingAnalysisEstimateStatus.Complete },
      found: [harness("claude-code", 40)],
      logBytes: 4096,
    } satisfies Partial<OnboardingDiscoveryInput>;

    for (const quality of [
      OnboardingEnumerationQuality.Whole,
      OnboardingEnumerationQuality.Withdrawn,
    ]) {
      const { progress } = foldOnboardingSessionDiscovery(
        input({ ...completeEstimate, quality })
      );
      expect(progress, quality).toEqual({
        percent: 100,
        status: OnboardingAnalysisProgressStatus.Measured,
      });
    }
    expect(
      expectMeasured(
        foldOnboardingSessionDiscovery(
          input({
            ...completeEstimate,
            quality: OnboardingEnumerationQuality.Withdrawn,
          })
        ).discovery
      ).sessionsFound
    ).toBeNull();
  });

  it("reports an unread analyzed store as null on each row and on the total, not zero", () => {
    const { discovery } = foldOnboardingSessionDiscovery(
      input({ analyzed: null, found: [harness("a", 7)] })
    );

    const measured = expectMeasured(discovery);
    expect(measured.sessionsAnalyzed).toBeNull();
    expect(measured.sources).toHaveLength(1);
    expect(expectDetected(measured.sources[0]).analyzed).toBeNull();
    expect(
      expectDetected(measured.sources[0]).analyzedWithheld
    ).toBeUndefined();
  });

  it("renders a harness proven absent as not-detected, contributing nothing to either total", () => {
    const { discovery } = foldOnboardingSessionDiscovery(
      input({
        absent: ["b"],
        analyzed: [harness("a", 5)],
        found: [harness("a", 5)],
      })
    );

    const measured = expectMeasured(discovery);
    expect(measured.sources).toHaveLength(2);
    const absentRow = measured.sources.find(
      (source) => source.label === "Label:b"
    );
    expect(absentRow?.detection.status).toBe("not-detected");
    expect(measured.sessionsFound).toBe(5);
    expect(measured.sessionsAnalyzed).toBe(5);
  });

  it("omits a source nothing counted, keeping only evidence-backed rows (ISS-11591)", () => {
    const { discovery } = foldOnboardingSessionDiscovery(
      input({
        absent: ["b"],
        analyzed: [harness("a", 4), harness("c", 9)],
        found: [harness("a", 5)],
      })
    );

    const measured = expectMeasured(discovery);
    expect(measured.sources).toEqual([
      {
        detection: { analyzed: 4, found: 5, status: "detected" },
        harness: "a",
        label: "Label:a",
      },
      { detection: { status: "not-detected" }, harness: "b", label: "Label:b" },
    ]);
    expect(measured.sources.map((source) => source.harness)).not.toContain("c");
    expect(measured.sessionsFound).toBe(5);
    expect(measured.sessionsAnalyzed).toBe(4);
  });

  it("lists no sources until the host reports a row of its own", () => {
    const { discovery } = foldOnboardingSessionDiscovery(
      input({
        analyzed: null,
        estimate: { status: OnboardingAnalysisEstimateStatus.Unavailable },
        found: null,
      })
    );

    expect(expectMeasured(discovery).sources).toEqual([]);
  });

  it("renders a harness in both found and absent once, as detected", () => {
    const { discovery } = foldOnboardingSessionDiscovery(
      input({
        absent: ["a"],
        analyzed: [harness("a", 2)],
        found: [harness("a", 5)],
      })
    );

    const measured = expectMeasured(discovery);
    expect(measured.sources).toHaveLength(1);
    expect(measured.sources[0].detection.status).toBe("detected");
  });

  it("returns the unknown discovery and progress when nothing was measured at all", () => {
    const result = foldOnboardingSessionDiscovery(
      input({ analyzed: null, found: null })
    );

    expect(result.discovery).toEqual({ status: "unknown" });
    expect(result.progress).toEqual({
      status: OnboardingAnalysisProgressStatus.Unknown,
    });
  });

  it("clamps the derived percentage at both bounds instead of reporting the raw overshoot or undershoot", () => {
    const { progress: overBytes } = foldOnboardingSessionDiscovery(
      input({ bytes: { eligible: 100, remaining: -20 }, found: null })
    );
    expect(expectMeasuredProgress(overBytes).percent).toBe(100);

    const { progress: underBytes } = foldOnboardingSessionDiscovery(
      input({ bytes: { eligible: 100, remaining: 140 }, found: null })
    );
    expect(expectMeasuredProgress(underBytes).percent).toBe(0);
  });

  it("names each row from the injected label function, not the raw harness key", () => {
    const { discovery } = foldOnboardingSessionDiscovery(
      input({
        absent: ["y"],
        analyzed: [harness("x", 1)],
        found: [harness("x", 3)],
        label: (key) => `Display(${key})`,
      })
    );

    const measured = expectMeasured(discovery);
    expect(measured.sources.map((source) => source.label)).toEqual([
      "Display(x)",
      "Display(y)",
    ]);
  });

  describe("an analyzed store that has outlived its transcripts", () => {
    it("states the analyzed count when it exceeds the found count", () => {
      const { discovery } = foldOnboardingSessionDiscovery(
        input({
          analyzed: [harness("claude", 2443)],
          found: [harness("claude", 940)],
        })
      );

      const measured = expectMeasured(discovery);
      expect(measured.sessionsAnalyzed).toBe(2443);
      expect(expectDetected(measured.sources[0]).analyzed).toBe(2443);
      expect(measured.sessionsFound).toBe(940);
    });

    it("declines the session ratio when the analyzed read overshoots its denominator, and measures the byte lane instead", () => {
      const { progress } = foldOnboardingSessionDiscovery(
        input({
          analyzed: [harness("claude", 2443)],
          bytes: { eligible: 400, remaining: 100 },
          found: [harness("claude", 940)],
        })
      );

      expect(expectMeasuredProgress(progress).percent).toBe(75);
    });

    it("declines the session ratio for a per-harness overshoot a sibling's headroom would otherwise absorb", () => {
      const { discovery, progress } = foldOnboardingSessionDiscovery(
        input({
          analyzed: [harness("claude", 2443)],
          bytes: { eligible: 400, remaining: 100 },
          found: [harness("claude", 940), harness("codex", 5000)],
        })
      );

      expect(expectMeasuredProgress(progress).percent).toBe(75);
      expect(expectMeasured(discovery).sessionsAnalyzed).toBe(2443);
    });

    it("names the withheld operand when the ratio is declined and no byte remainder exists", () => {
      const { progress } = foldOnboardingSessionDiscovery(
        input({
          analyzed: [harness("claude", 2443)],
          bytes: null,
          found: [harness("claude", 940)],
        })
      );

      expect(progress).toEqual({
        missing: OnboardingProgressOperand.AnalyzedSessions,
        status: OnboardingAnalysisProgressStatus.Unavailable,
      });
    });

    it("refuses a complete estimate the claim the declined session ratio could not make", () => {
      const { progress } = foldOnboardingSessionDiscovery(
        input({
          analyzed: [harness("claude", 2443)],
          bytes: null,
          estimate: { status: OnboardingAnalysisEstimateStatus.Complete },
          found: [harness("claude", 940)],
        })
      );

      expect(progress).toEqual({
        missing: OnboardingProgressOperand.AnalyzedSessions,
        status: OnboardingAnalysisProgressStatus.Unavailable,
      });
    });

    it("marks the row that overshot as withheld so it does not sweep on forever", () => {
      const { discovery } = foldOnboardingSessionDiscovery(
        input({
          analyzed: [harness("claude", 2443)],
          found: [harness("claude", 940), harness("codex", 5000)],
        })
      );

      const [claude, codex] =
        expectMeasured(discovery).sources.map(expectDetected);
      expect(claude.analyzedWithheld).toBe(true);
      expect(codex.analyzed).toBe(0);
      expect(codex.analyzedWithheld).toBeUndefined();
    });

    it("leaves a reconcilable read unmarked, so a pending row may honestly sweep", () => {
      const { discovery } = foldOnboardingSessionDiscovery(
        input({
          analyzed: [harness("claude", 500)],
          found: [harness("claude", 940)],
        })
      );

      for (const source of expectMeasured(discovery).sources) {
        expect(expectDetected(source).analyzedWithheld).toBeUndefined();
      }
    });

    it("states an analyzed count that exactly equals its found count", () => {
      const { discovery, progress } = foldOnboardingSessionDiscovery(
        input({
          analyzed: [harness("claude", 250)],
          found: [harness("claude", 250)],
        })
      );

      const measured = expectMeasured(discovery);
      expect(measured.sessionsAnalyzed).toBe(250);
      expect(expectMeasuredProgress(progress).percent).toBe(100);
    });

    it("states an analyzed count below its found count as the unsaturated ratio", () => {
      const { discovery, progress } = foldOnboardingSessionDiscovery(
        input({
          analyzed: [harness("claude", 500)],
          found: [harness("claude", 940)],
        })
      );

      const measured = expectMeasured(discovery);
      expect(measured.sessionsAnalyzed).toBe(500);
      expect(expectMeasuredProgress(progress).percent).toBe(53);
    });

    it("keeps one harness above its found count from withdrawing the read of its siblings", () => {
      const { discovery } = foldOnboardingSessionDiscovery(
        input({
          analyzed: [harness("claude", 2443), harness("codex", 4)],
          found: [harness("claude", 940), harness("codex", 146)],
        })
      );

      const measured = expectMeasured(discovery);
      expect(
        measured.sources.map((source) => expectDetected(source).analyzed)
      ).toEqual([2443, 4]);
      expect(measured.sessionsAnalyzed).toBe(2447);
    });

    it("attaches no analyzed count to a harness whose found population is zero", () => {
      const { discovery } = foldOnboardingSessionDiscovery(
        input({
          analyzed: [harness("claude", 2443)],
          found: [harness("claude", 0)],
          logBytes: 999,
        })
      );

      const measured = expectMeasured(discovery);
      expect(measured.sources).toEqual([]);
      expect(measured.sessionsAnalyzed).toBeNull();
      expect(measured.sessionsFound).toBeNull();
    });

    it("keeps stating the analyzed count across polls once a frozen found count is overtaken", () => {
      const frozenFound = [harness("claude", 940)];
      const polls = [700, 940, 1500, 2443].map(
        (analyzed) =>
          foldOnboardingSessionDiscovery(
            input({
              analyzed: [harness("claude", analyzed)],
              found: frozenFound,
            })
          ).discovery
      );

      expect(
        polls.map((discovery) => expectMeasured(discovery).sessionsAnalyzed)
      ).toEqual([700, 940, 1500, 2443]);
    });
  });

  it("states the byte percentage on the operator's own shape, where the session ratio is declined (ISS-10624)", () => {
    const { discovery, progress } = foldOnboardingSessionDiscovery(
      input({
        analyzed: OPERATOR_ANALYZED,
        bytes: { eligible: 1000, remaining: 640 },
        estimate: { status: OnboardingAnalysisEstimateStatus.Calculating },
        found: OPERATOR_FOUND,
        logBytes: 8192,
      })
    );

    const measured = expectMeasured(discovery);
    expect(measured.sessionsFound).toBe(1092);
    expect(measured.sessionsAnalyzed).toBe(2600);
    expect(progress).toEqual({
      percent: 36,
      status: OnboardingAnalysisProgressStatus.Measured,
    });
  });

  it("withholds rather than sweeping when that same shape has no byte position either", () => {
    const { progress } = foldOnboardingSessionDiscovery(
      input({
        analyzed: OPERATOR_ANALYZED,
        bytes: null,
        estimate: { status: OnboardingAnalysisEstimateStatus.Calculating },
        found: OPERATOR_FOUND,
        logBytes: 8192,
      })
    );

    expect(progress).toEqual({
      missing: OnboardingProgressOperand.AnalyzedSessions,
      status: OnboardingAnalysisProgressStatus.Unavailable,
    });
  });

  it("keeps `unknown` while the analyzed read is still pending over a found population", () => {
    const { discovery, progress } = foldOnboardingSessionDiscovery(
      input({
        analyzed: null,
        bytes: null,
        estimate: { status: OnboardingAnalysisEstimateStatus.Calculating },
        found: OPERATOR_FOUND,
        logBytes: 8192,
      })
    );

    const measured = expectMeasured(discovery);
    expect(measured.sessionsFound).toBe(1092);
    expect(measured.sessionsAnalyzed).toBeNull();
    for (const source of measured.sources) {
      if (source.detection.status === "detected") {
        expect(source.detection.analyzedWithheld).toBeUndefined();
      }
    }
    expect(progress).toEqual({
      status: OnboardingAnalysisProgressStatus.Unknown,
    });
  });

  it("keeps `unknown` for a screen that has no population at all", () => {
    const { progress } = foldOnboardingSessionDiscovery(
      input({ analyzed: null, bytes: null, found: null, logBytes: 8192 })
    );

    expect(progress).toEqual({
      status: OnboardingAnalysisProgressStatus.Unknown,
    });
  });

  it("states both counts when a source reports more analyzed than found", () => {
    const { discovery, progress } = foldOnboardingSessionDiscovery(
      input({
        analyzed: [harness("claude", 300), harness("codex", 4)],
        found: [harness("claude", 250), harness("codex", 10)],
      })
    );

    const measured = expectMeasured(discovery);
    expect(measured.sessionsFound).toBe(260);
    expect(sumDetectedFound(measured.sources)).toBe(260);
    expect(measured.sessionsAnalyzed).toBe(304);
    expect(expectDetected(measured.sources[0]).analyzedWithheld).toBe(true);
    expect(
      expectDetected(measured.sources[1]).analyzedWithheld
    ).toBeUndefined();
    expect(progress).toEqual({
      missing: OnboardingProgressOperand.AnalyzedSessions,
      status: OnboardingAnalysisProgressStatus.Unavailable,
    });
  });

  it("holds only the row that overshot, leaving a sibling whose own ratio divides", () => {
    const { discovery, progress } = foldOnboardingSessionDiscovery(
      input({
        analyzed: [harness("claude", 2443), harness("codex", 4)],
        found: [harness("claude", 940), harness("codex", 146)],
      })
    );

    const measured = expectMeasured(discovery);
    const [claude, codex] = measured.sources.map(expectDetected);
    expect(claude.analyzedWithheld).toBe(true);
    expect(codex.analyzedWithheld).toBeUndefined();
    expect(getSourceProgressPercent(codex)).toBe(3);
    expect(progress).toEqual({
      missing: OnboardingProgressOperand.AnalyzedSessions,
      status: OnboardingAnalysisProgressStatus.Unavailable,
    });
  });

  describe("an analyzed read carrying an impossible count", () => {
    const impossible: readonly (readonly [string, number])[] = [
      ["negative", -5],
      ["fractional", 1.5],
      ["not a number", Number.NaN],
      ["infinite", Number.POSITIVE_INFINITY],
      ["past the safe-integer range", Number.MAX_SAFE_INTEGER + 2],
    ];

    for (const [name, sessions] of impossible) {
      it(`withdraws the analyzed half whole when one harness reports a ${name} count`, () => {
        const { discovery, progress } = foldOnboardingSessionDiscovery(
          input({
            analyzed: [harness("claude", sessions), harness("codex", 4)],
            found: [harness("claude", 940), harness("codex", 146)],
          })
        );

        const measured = expectMeasured(discovery);
        expect(measured.sessionsAnalyzed).toBeNull();
        for (const source of measured.sources) {
          expect(expectDetected(source).analyzed).toBeNull();
          expect(expectDetected(source).analyzedWithheld).toBe(true);
        }
        expect(measured.sessionsFound).toBe(1086);
        expect(sumDetectedFound(measured.sources)).toBe(1086);
        expect(progress).toEqual({
          missing: OnboardingProgressOperand.AnalyzedSessions,
          status: OnboardingAnalysisProgressStatus.Unavailable,
        });
      });

      it(`keeps a discovered harness's valid count when an UNDISCOVERED one reports a ${name} count`, () => {
        const { discovery } = foldOnboardingSessionDiscovery(
          input({
            analyzed: [harness("claude", 400), harness("ghost", sessions)],
            found: [harness("claude", 940)],
          })
        );

        const measured = expectMeasured(discovery);
        expect(measured.sessionsAnalyzed).toBe(400);
        expect(expectDetected(measured.sources[0]).analyzed).toBe(400);
      });
    }
  });
});

const OPERATOR_FOUND: readonly OnboardingHarnessSessions[] = [
  { harness: "claude", sessions: 946 },
  { harness: "codex", sessions: 146 },
];

const OPERATOR_ANALYZED: readonly OnboardingHarnessSessions[] = [
  { harness: "claude", sessions: 2454 },
  { harness: "codex", sessions: 146 },
  { harness: "opencode", sessions: 714 },
];

function input(
  overrides: Partial<OnboardingDiscoveryInput> = {}
): OnboardingDiscoveryInput {
  return {
    absent: [],
    analyzed: [],
    bytes: null,
    estimate: { status: OnboardingAnalysisEstimateStatus.Unknown },
    found: [],
    label: (key) => `Label:${key}`,
    logBytes: null,
    quality: OnboardingEnumerationQuality.Whole,
    ...overrides,
  };
}

function harness(name: string, sessions: number): OnboardingHarnessSessions {
  return { harness: name, sessions };
}

function sumDetectedFound(sources: readonly OnboardingSessionSource[]): number {
  return sources.reduce(
    (total, source) =>
      total +
      (source.detection.status === "detected" ? source.detection.found : 0),
    0
  );
}

function expectDetected(source: OnboardingSessionSource) {
  if (source.detection.status !== "detected") {
    throw new Error(`expected a detected row, got ${source.detection.status}`);
  }
  return source.detection;
}

function expectMeasured(discovery: OnboardingSessionDiscovery) {
  if (discovery.status !== "measured") {
    throw new Error("expected a measured discovery");
  }
  return discovery;
}

function expectMeasuredProgress(progress: OnboardingAnalysisProgress) {
  if (progress.status !== OnboardingAnalysisProgressStatus.Measured) {
    throw new Error("expected a measured progress");
  }
  return progress;
}
